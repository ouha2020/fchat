import { NextResponse } from "next/server";
import { z } from "zod";

import {
  ApiRequestError,
  badRequest,
  readJsonBody,
  rejectMismatchedOrigin,
} from "@/lib/apiSecurity";
import { validateMemberCredentials } from "@/lib/memberAuthServer";
import {
  avatarStoragePathBelongsToFamily,
  createStorageMediaRef,
  resolveStorageMediaRef,
} from "@/lib/mediaRefs";
import { isSafeHttpUrl } from "@/lib/security";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";
import { memberTokenSchema, uuidSchema } from "@/lib/validation";

export const runtime = "nodejs";

const SIGNED_URL_EXPIRES_SECONDS = 5 * 60;

const MAX_BATCH_ITEMS = 20;

const signItemSchema = z.object({
  ref: z.string().trim().min(1).max(2048),
  messageId: uuidSchema.optional().nullable(),
  contextEventId: uuidSchema.optional().nullable(),
});

const signMediaSchema = z.object({
  memberId: uuidSchema,
  memberToken: memberTokenSchema,
  ref: z.string().trim().min(1).max(2048).optional(),
  messageId: uuidSchema.optional().nullable(),
  contextEventId: uuidSchema.optional().nullable(),
  items: z.array(signItemSchema).min(1).max(MAX_BATCH_ITEMS).optional(),
}).refine((value) => Boolean(value.items?.length) || Boolean(value.ref), {
  message: "invalid_media_ref",
});

function resolveSigningRef(ref: string) {
  const media = resolveStorageMediaRef(ref);
  if (media?.path.startsWith("avatars/") && media.bucket !== "chat-images") return null;
  return media;
}

export async function POST(request: Request) {
  const originError = rejectMismatchedOrigin(request);
  if (originError) return originError;

  try {
    const input = signMediaSchema.parse(await readJsonBody<unknown>(request));
    if (input.items) {
      return await handleBatchSign(input.memberId, input.memberToken, input.items);
    }

    const ref = input.ref!;
    const media = resolveSigningRef(ref);
    if (!media) throw new ApiRequestError("invalid_media_ref", 400);
    const storageRef = createStorageMediaRef(media.bucket, media.path);
    const acceptedRefs = Array.from(new Set([ref, storageRef]));

    const member = await validateMemberCredentials(
      input.memberId,
      input.memberToken,
    );
    if (!member) throw new ApiRequestError("unauthorized", 401);

    const sb = getSupabaseAdmin();
    if (input.messageId) {
      await assertMessageMediaVisible({
        familyId: member.family_id,
        memberId: member.member_id,
        messageId: input.messageId,
        acceptedRefs,
      });
    }
    if (input.contextEventId) {
      await assertContextMediaVisible({
        familyId: member.family_id,
        memberId: member.member_id,
        contextEventId: input.contextEventId,
        acceptedRefs,
      });
    }
    if (
      !input.messageId && !input.contextEventId &&
      !avatarStoragePathBelongsToFamily(media.path, member.family_id) &&
      !(await isRefInFamilyAlbum(member.family_id, acceptedRefs))
    ) {
      throw new ApiRequestError("forbidden", 403);
    }

    const { data, error } = await sb.storage
      .from(media.bucket)
      .createSignedUrl(media.path, SIGNED_URL_EXPIRES_SECONDS);
    if (error || !data?.signedUrl || !isSafeHttpUrl(data.signedUrl)) {
      throw new ApiRequestError("media_sign_failed", 500);
    }

    return NextResponse.json({
      url: data.signedUrl,
      expiresIn: SIGNED_URL_EXPIRES_SECONDS,
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    return badRequest(err, "media_sign_failed");
  }
}

async function handleBatchSign(
  memberId: string,
  memberToken: string,
  items: Array<z.infer<typeof signItemSchema>>,
) {
  const member = await validateMemberCredentials(memberId, memberToken);
  if (!member) throw new ApiRequestError("unauthorized", 401);

  const parsed = items.map((item) => {
    const media = resolveSigningRef(item.ref);
    if (!media) return { item, media: null, acceptedRefs: [] as string[] };
    const storageRef = createStorageMediaRef(media.bucket, media.path);
    return { item, media, acceptedRefs: Array.from(new Set([item.ref, storageRef])) };
  });

  const albumCandidateRefs = Array.from(
    new Set(
      parsed.flatMap(({ item, media, acceptedRefs }) =>
        media &&
        !item.messageId &&
        !item.contextEventId &&
        !avatarStoragePathBelongsToFamily(media.path, member.family_id)
          ? acceptedRefs
          : [],
      ),
    ),
  );

  const sb = getSupabaseAdmin();
  const messageIds = new Set<string>();
  const eventIds = new Set<string>();
  for (const { item, media } of parsed) {
    if (!media) continue;
    if (item.messageId) messageIds.add(item.messageId.toLowerCase());
    if (item.contextEventId) eventIds.add(item.contextEventId.toLowerCase());
  }

  const [messageRefs, eventRefs, albumRefs] = await Promise.all([
    visibleMessageRefs(member.family_id, member.member_id, [...messageIds]),
    visibleContextRefs(member.family_id, member.member_id, [...eventIds]),
    visibleAlbumRefs(member.family_id, albumCandidateRefs),
  ]);

  const results = await Promise.all(
    parsed.map(async ({ item, media, acceptedRefs }) => {
      if (!media) return { url: null };
      // A matching album or another authorized row in the batch is never
      // evidence of access to the specific message or event requested.
      if (item.messageId && !matchesRef(messageRefs, item.messageId, acceptedRefs)) return { url: null };
      if (item.contextEventId && !matchesRef(eventRefs, item.contextEventId, acceptedRefs)) return { url: null };
      if (!item.messageId && !item.contextEventId &&
          !avatarStoragePathBelongsToFamily(media.path, member.family_id) &&
          !acceptedRefs.some((ref) => albumRefs.has(ref))) return { url: null };

      const { data, error } = await sb.storage
        .from(media.bucket)
        .createSignedUrl(media.path, SIGNED_URL_EXPIRES_SECONDS);
      if (error || !data?.signedUrl || !isSafeHttpUrl(data.signedUrl)) {
        throw new ApiRequestError("media_sign_failed", 500);
      }
      return { url: data.signedUrl };
    }),
  );

  return NextResponse.json(
    { results, expiresIn: SIGNED_URL_EXPIRES_SECONDS },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

async function isRefInFamilyAlbum(
  familyId: string,
  acceptedRefs: string[],
): Promise<boolean> {
  const sb = getSupabaseAdmin();
  const { data, error } = await sb
    .from("album_items")
    .select("id")
    .eq("family_id", familyId)
    .in("image_ref", acceptedRefs)
    .limit(1);
  if (error) throw new ApiRequestError("media_sign_failed", 500);
  return Boolean(data && data.length > 0);
}

type VisibleRefs = Map<string, string[]>;

function matchesRef(visible: VisibleRefs, id: string, refs: string[]) {
  return visible.get(id.toLowerCase())?.some((ref) => refs.includes(ref)) ?? false;
}

async function visibleAlbumRefs(familyId: string, refs: string[]) {
  const allowed = new Set<string>();
  if (!refs.length) return allowed;
  const { data, error } = await getSupabaseAdmin().from("album_items")
    .select("image_ref").eq("family_id", familyId).in("image_ref", refs);
  if (error) throw new ApiRequestError("media_sign_failed", 500);
  for (const row of data ?? []) {
    if (typeof row.image_ref === "string") allowed.add(row.image_ref);
  }
  return allowed;
}

// Build request-local maps only from the intersection of the family rows
// and the authenticated member's recipient rows. Never sign on a read error.
async function visibleMessageRefs(familyId: string, memberId: string, ids: string[]): Promise<VisibleRefs> {
  const allowed: VisibleRefs = new Map();
  if (!ids.length) return allowed;
  const sb = getSupabaseAdmin();
  const [recipients, messages] = await Promise.all([
    sb.from("message_recipients").select("message_id")
      .eq("family_id", familyId).eq("member_id", memberId).in("message_id", ids),
    sb.from("messages").select("id,image_url,audio_url")
      .eq("family_id", familyId).is("deleted_at", null).in("id", ids),
  ]);
  if (recipients.error || messages.error) throw new ApiRequestError("media_sign_failed", 500);
  const received = new Set((recipients.data ?? []).map(row => row.message_id));
  for (const row of messages.data ?? []) {
    if (received.has(row.id)) {
      allowed.set(row.id, [row.image_url, row.audio_url].filter((ref): ref is string => typeof ref === "string"));
    }
  }
  return allowed;
}

async function visibleContextRefs(familyId: string, memberId: string, ids: string[]): Promise<VisibleRefs> {
  const allowed: VisibleRefs = new Map();
  if (!ids.length) return allowed;
  const sb = getSupabaseAdmin();
  const [recipients, events] = await Promise.all([
    sb.from("family_context_event_recipients").select("event_id")
      .eq("family_id", familyId).eq("member_id", memberId).in("event_id", ids),
    sb.from("family_context_events").select("id,audio_url")
      .eq("family_id", familyId).in("id", ids),
  ]);
  if (recipients.error || events.error) throw new ApiRequestError("media_sign_failed", 500);
  const received = new Set((recipients.data ?? []).map(row => row.event_id));
  for (const row of events.data ?? []) {
    if (received.has(row.id) && typeof row.audio_url === "string") allowed.set(row.id, [row.audio_url]);
  }
  return allowed;
}

async function assertMessageMediaVisible({
  familyId,
  memberId,
  messageId,
  acceptedRefs,
}: {
  familyId: string;
  memberId: string;
  messageId: string;
  acceptedRefs: string[];
}) {
  const refs = await visibleMessageRefs(familyId, memberId, [messageId.toLowerCase()]);
  if (!matchesRef(refs, messageId, acceptedRefs)) throw new ApiRequestError("forbidden", 403);
}

async function assertContextMediaVisible({
  familyId,
  memberId,
  contextEventId,
  acceptedRefs,
}: {
  familyId: string;
  memberId: string;
  contextEventId: string;
  acceptedRefs: string[];
}) {
  const refs = await visibleContextRefs(familyId, memberId, [contextEventId.toLowerCase()]);
  if (!matchesRef(refs, contextEventId, acceptedRefs)) throw new ApiRequestError("forbidden", 403);
}
