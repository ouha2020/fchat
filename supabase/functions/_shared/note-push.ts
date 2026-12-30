import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

// Node and Deno use different Web Push clients and secret stores.
interface Transport {
  send(sub: { endpoint: string; p256dh: string; auth: string }, payload: string): Promise<unknown>;
  isGonePushError(error: unknown): boolean;
}

interface Lease { member_id: string; family_id: string; note_id: string; claimed_at: string }

// Subscription endpoints originate on a client. Limit outbound requests to
// the HTTPS push providers used by the supported browsers.
export function supportedPushURL(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.port && !url.username && !url.password &&
      /^(?:fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|(?:[a-z0-9-]+\.)?push\.apple\.com|(?:[a-z0-9-]+\.)?notify\.windows\.com)$/.test(url.hostname);
  } catch { return false; }
}

export function notePayload(noteId: string, familyId: string) {
  return JSON.stringify({
    type: "note-complete", title: "Family Chat", body: "一份共享清单已完成",
    familyId, url: "/notes?item=" + encodeURIComponent(noteId), tag: "note-" + noteId,
  });
}

type Outcome = "sent" | "skipped" | "retry";

async function deliver(db: SupabaseClient, transport: Transport, lease: Lease): Promise<Outcome> {
  const { note_id, member_id, family_id, claimed_at } = lease;
  const [presence, devices] = await Promise.all([
    db.from("user_presence").select("member_id").eq("family_id", family_id).eq("member_id", member_id)
      .eq("is_active", true).gt("last_seen_at", new Date(Date.now() - 60_000).toISOString()).limit(1),
    db.from("push_subscriptions").select("id, endpoint, p256dh, auth")
      .eq("family_id", family_id).eq("member_id", member_id).eq("enabled", true).eq("messages_enabled", true),
  ]);
  if (presence.error || devices.error) return "retry";
  const key = { member_id, note_id, claimed_at, active: true };
  let sent = false;
  if (!presence.data.length && devices.data.length) {
    // Undo, read or revocation while fetching endpoints cancels delivery.
    const live = await db.from("note_completions").select("member_id").match(key)
      .is("read_at", null).is("pushed_at", null).maybeSingle();
    if (live.error) return "retry";
    if (!live.data) return "skipped";
    let retry = false;
    for (const sub of devices.data) {
      if (!supportedPushURL(sub.endpoint)) continue;
      try {
        await transport.send(sub, notePayload(note_id, family_id));
        sent = true;
      } catch (error) {
        if (transport.isGonePushError(error)) {
          const disabled = await db.from("push_subscriptions").update({
            enabled: false, disabled_at: new Date().toISOString(), disabled_reason: "gone",
          }).eq("id", sub.id).eq("family_id", family_id).eq("member_id", member_id).eq("endpoint", sub.endpoint);
          if (disabled.error) retry = true;
        } else retry = true;
      }
    }
    if (retry && !sent) return "retry"; // The next authenticated flush can reclaim an expired lease.
  }
  const { error } = await db.from("note_completions").update({ pushed_at: new Date().toISOString() })
    .match(key).is("read_at", null).is("pushed_at", null);
  if (error) return "retry";
  return sent ? "sent" : "skipped";
}

export async function flushNotePush(
  db: SupabaseClient,
  transport: Transport,
  trigger?: { noteId: string; actorId: string },
) {
  const { data, error } = await db.rpc("claim_note_push", {
    p_note_id: trigger?.noteId ?? null, p_actor_id: trigger?.actorId ?? null,
  });
  if (error) throw new Error("note_delivery_unavailable");
  const leases = (data ?? []) as Lease[];
  // One outcome per recipient lease, never per device. Only the authenticated
  // scheduler gets these counters, without subscription or member details.
  const stats = { claimed: leases.length, sent: 0, skipped: 0, retry: 0 };
  for (let start = 0; start < leases.length; start += 8) {
    const batch = await Promise.allSettled(leases.slice(start, start + 8).map(lease => deliver(db, transport, lease)));
    for (const result of batch) stats[result.status === "fulfilled" ? result.value : "retry"]++;
  }
  return stats;
}

// Keep message counters at the top level. A failed queue must not hide the other queue's result.
export async function settlePushFlush<T extends { ok: boolean }>(
  messages: Promise<T>,
  notes: ReturnType<typeof flushNotePush>,
) {
  const [regular, delivery] = await Promise.allSettled([messages, notes]);
  const summary = delivery.status === "fulfilled"
    ? { ok: delivery.value.retry === 0, ...delivery.value }
    : { ok: false, error: "note_delivery_unavailable" };
  if (regular.status === "rejected") {
    return { status: 500, body: { ok: false, error: "push_flush_failed", notes: summary } };
  }
  return {
    status: summary.ok ? 200 : 503,
    body: { ...regular.value, ok: regular.value.ok && summary.ok, notes: summary },
  };
}
