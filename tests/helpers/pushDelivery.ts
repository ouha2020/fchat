import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { vi } from "vitest";

import * as options from "@/supabase/functions/_shared/delivery-options";
import * as push from "@/lib/webPushServer";

type Row = Record<string, unknown>;

// Only the PostgREST operations used by the two push workers. Reads return
// snapshots so writes cannot silently change a previously selected candidate.
class Query {
  private filters: ((row: Row) => boolean)[] = [];
  private changes?: Row;
  private sort?: string;
  private count?: number;

  constructor(private rows: Row[]) {}
  select() { return this; }
  eq(key: string, value: unknown) { return this.where(row => row[key] === value); }
  is(key: string, value: null) { return this.eq(key, value); }
  not(key: string, op: "is", value: null) {
    if (op !== "is") throw new Error("Unexpected operator");
    return this.where(row => row[key] !== value);
  }
  in(key: string, values: unknown[]) { return this.where(row => values.includes(row[key])); }
  lt(key: string, value: string | number) { return this.where(row => (row[key] as typeof value) < value); }
  lte(key: string, value: string) { return this.where(row => (row[key] as string) <= value); }
  gt(key: string, value: string) { return this.where(row => (row[key] as string) > value); }
  order(key: string) { this.sort = key; return this; }
  limit(count: number) { this.count = count; return this; }
  update(changes: Row) { this.changes = changes; return this; }
  insert(values: Row[]) {
    for (const value of values) this.rows.push({ id: String(this.rows.length), ...value });
    return { error: null };
  }
  private where(filter: (row: Row) => boolean) { this.filters.push(filter); return this; }
  private run() {
    const rows = this.rows.filter(row => this.filters.every(filter => filter(row)));
    const key = this.sort;
    if (key) rows.sort((a, b) => String(a[key]).localeCompare(String(b[key])));
    return rows.slice(0, this.count).map(row => ({ ...Object.assign(row, this.changes) }));
  }
  maybeSingle() { return { data: this.run()[0] ?? null, error: null }; }
  then(resolve: (result: { data: Row[]; error: null }) => void) {
    resolve({ data: this.run(), error: null });
  }
}

export function fixture() {
  const now = new Date().toISOString();
  const target = { family_id: "home", member_id: "child" };
  const message = { id: "msg", family_id: "home", sender_member_id: "parent", recipient_member_id: "child",
    message_type: "text", deleted_at: null as string | null, push_requested_at: null };
  const recipient = { ...target, message_id: "msg", delivery_state: "pending", read_at: null,
    delivered_at: null, notified_at: null, created_at: now };
  const subscription = { ...target, id: "phone", endpoint: "https://push.example.test/phone",
    enabled: true, messages_enabled: true, location_enabled: true, auth: "fixture", p256dh: "fixture" };
  const presence = { ...target, current_page: "chat", is_active: false,
    last_seen_at: new Date(Date.now() - 5_000).toISOString() };
  const item = { id: "item", family_id: "home", creator_member_id: "child", assignee_member_id: "child",
    status: "active", visibility: "private", deleted_at: null, starts_at: now, remind_at: now, reminded_at: null };
  const reminder = { ...target, id: "delivery", schedule_item_id: "item", scheduled_for: now,
    reminder_kind: "before_start", status: "pending", attempt_count: 0 };
  const members = ["parent", "child"].map(id => ({ id, nickname: id, family_id: "home", status: "active" }));
  const logs: Row[] = [];
  const subscriptions = [subscription];
  const tables: Record<string, Row[]> = {
    messages: [message], family_members: members, message_recipients: [recipient],
    user_presence: [presence], push_delivery_logs: logs, push_subscriptions: subscriptions,
    family_schedule_items: [item], family_schedule_reminder_deliveries: [reminder],
  };
  const db = {
    from: (name: string) => new Query(tables[name]),
    rpc(name: string, args: { p_mode: string }) {
      if (name === "ensure_overdue_schedule_reminders") return { error: null };
      if (name !== "claim_schedule_reminder_deliveries") throw new Error(name);
      if (args.p_mode !== "due" || reminder.status !== "pending") return { data: [], error: null };
      reminder.status = "processing";
      reminder.attempt_count++;
      return { data: [{ ...reminder }], error: null };
    },
  };
  return { db, message, recipient, members, logs, subscriptions, presence, item, reminder,
    sendNotification: vi.fn().mockResolvedValue({ statusCode: 201 }) };
}

// Execute the repository's Deno entry points, with the clock,
// database and transport injected. No network or production secrets.
export function edgeWorker(name: "schedule-reminders" | "message-push", state: ReturnType<typeof fixture>) {
  const source = readFileSync(new URL("../../supabase/functions/" + name + "/index.ts", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  type Handler = (mode: string) => Promise<{ ok: boolean }>;
  let handler: Handler;
  const modules: Record<string, unknown> = {
    "jsr:@supabase/functions-js/edge-runtime.d.ts": {},
    "../_shared/delivery-options.ts": options,
    "../_shared/runtime.ts": {
      getServiceClient: () => state.db, requireCronSecret: () => null,
      readMode: (mode: string) => mode, jsonResponse: (body: unknown) => body,
      unique: (values: unknown[]) => [...new Set(values.filter(Boolean))],
      isPresent: (value: unknown) => value != null,
    },
    "../_shared/web-push.ts": {
      ...push, getWebPush: () => state, numericPushStatus: push.pushErrorStatus,
      truncateError: () => "fixture",
    },
  };
  runInNewContext(outputText, {
    Date, console, exports: {}, Deno: { serve: (callback: Handler) => { handler = callback; } },
    require: (id: string) => {
      if (!(id in modules)) throw new Error("Unexpected dependency " + id);
      return modules[id];
    },
  });
  return async (mode: "flush" | "retry") => {
    const result = await handler(mode);
    if (!result.ok) throw new Error(name + " failed");
    return result;
  };
}
