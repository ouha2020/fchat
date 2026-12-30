import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { vi } from "vitest";

import * as cronSecret from "@/supabase/functions/_shared/cron-secret";
import * as options from "@/supabase/functions/_shared/delivery-options";
import * as endpoints from "@/supabase/functions/_shared/push-endpoint.js";
import * as notePush from "@/supabase/functions/_shared/note-push";

type Row = Record<string, unknown>;

// Only the PostgREST operations used by the two push workers. Reads return
// snapshots so writes cannot silently change a previously selected candidate.
class Query {
  private filters: ((row: Row) => boolean)[] = [];
  private changes?: Row;
  private sort?: string;
  private count?: number;

  private joinMessages = false;
  constructor(private rows: Row[], private messages: Row[]) {}
  select(columns = "") {
    this.joinMessages = columns.includes("messages!inner(created_at)");
    return this;
  }
  private value(row: Row, key: string) {
    if (key !== "messages.created_at") return row[key];
    if (!this.joinMessages) throw new Error("Missing inner message join");
    return this.messages.find(message => message.id === row.message_id)?.created_at;
  }
  eq(key: string, value: unknown) { return this.where(row => row[key] === value); }
  match(key: Row) {
    for (const [column, value] of Object.entries(key)) this.eq(column, value);
    return this;
  }
  is(key: string, value: null) { return this.eq(key, value); }
  not(key: string, op: "is", value: null) {
    if (op !== "is") throw new Error("Unexpected operator");
    return this.where(row => row[key] !== value);
  }
  in(key: string, values: unknown[]) { return this.where(row => values.includes(row[key])); }
  lt(key: string, value: string | number) { return this.where(row => (this.value(row, key) as typeof value) < value); }
  lte(key: string, value: string) { return this.where(row => (this.value(row, key) as string) <= value); }
  gt(key: string, value: string) { return this.where(row => (this.value(row, key) as string) > value); }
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
    message_type: "text", created_at: now, deleted_at: null as string | null, push_requested_at: null };
  const recipient = { ...target, message_id: "msg", delivery_state: "pending", read_at: null,
    delivered_at: null as string | null, notified_at: null, created_at: now };
  const subscription = { ...target, id: "phone", endpoint: "https://fcm.googleapis.com/phone",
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
    note_completions: [], family_context_events: [],
    family_schedule_items: [item], family_schedule_reminder_deliveries: [reminder],
  };
  const db = {
    from: (name: string) => new Query(tables[name], tables.messages),
    rpc(name: string, args: Row): { data?: Row[]; error: null | { message: string } } {
      if (name === "claim_note_push") return { data: [], error: null };
      if (name === "ensure_overdue_schedule_reminders") return { error: null };
      if (name !== "claim_schedule_reminder_deliveries") throw new Error(name);
      if (args.p_mode !== "due" || reminder.status !== "pending") return { data: [], error: null };
      reminder.status = "processing";
      reminder.attempt_count++;
      return { data: [{ ...reminder }], error: null };
    },
  };
  return { db, message, recipient, members, logs, subscriptions, presence, item, reminder,
    messages: tables.messages, recipients: tables.message_recipients, completions: tables.note_completions,
    contextEvents: tables.family_context_events,
    sendNotification: vi.fn().mockResolvedValue({ statusCode: 201 }) };
}

function transpileEdge(file: string) {
  const source = readFileSync(new URL("../../supabase/functions/" + file, import.meta.url), "utf8");
  return ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
}

type Worker = "schedule-reminders" | "message-push";
type Handler = (request: Request) => Promise<Response>;
const runtime = transpileEdge("_shared/runtime.ts");
const webPush = transpileEdge("_shared/web-push.ts");

// Run the real secret check and mode selection. Only the database and
// notification transport are synthetic. No environment or network access.
export function edgeHandler(name: Worker, state: ReturnType<typeof fixture>, secrets: Record<string, string>) {
  let handler: Handler;
  const variables: Record<string, string> = {
    SUPABASE_URL: "https://fixture.invalid", SUPABASE_SERVICE_ROLE_KEY: "fixture",
    VAPID_PUBLIC_KEY: "fixture", VAPID_PRIVATE_KEY: "fixture", ...secrets,
  };
  const Deno = {
    env: { get: (key: string) => variables[key] },
    serve: (callback: Handler) => { handler = callback; },
  };
  const runtimeExports = {};
  runInNewContext(runtime, {
    Date, Deno, Response, URL, exports: runtimeExports,
    require: (id: string) => {
      if (id === "./cron-secret.ts") return cronSecret;
      if (id !== "npm:@supabase/supabase-js@2") throw new Error("Unexpected dependency " + id);
      return { createClient: () => state.db };
    },
  });
  const pushExports = {};
  runInNewContext(webPush, {
    Deno, exports: pushExports,
    require: (id: string) => {
      if (id === "./push-endpoint.js") return endpoints;
      if (id !== "npm:web-push@3.6.7") throw new Error("Unexpected dependency " + id);
      return { default: { setVapidDetails: vi.fn(), sendNotification: state.sendNotification } };
    },
  });
  const modules: Record<string, unknown> = {
    "jsr:@supabase/functions-js/edge-runtime.d.ts": {},
    "../_shared/delivery-options.ts": options,
    "../_shared/note-push.ts": notePush,
    "../_shared/runtime.ts": runtimeExports,
    "../_shared/web-push.ts": pushExports,
  };
  runInNewContext(transpileEdge(name + "/index.ts"), {
    Date, console, exports: {}, Deno,
    require: (id: string) => {
      if (!(id in modules)) throw new Error("Unexpected dependency " + id);
      return modules[id];
    },
  });
  return (request: Request) => handler(request);
}

export function edgeWorker(name: Worker, state: ReturnType<typeof fixture>) {
  const key = name === "message-push" ? "PUSH_FLUSH_SECRET" : "SCHEDULE_REMINDER_SECRET";
  const handler = edgeHandler(name, state, { [key]: "fixture-" + name });
  return async (mode: "flush" | "retry") => {
    const response = await handler(new Request("https://fixture.invalid/" + name + "?mode=" + mode, {
      method: "POST", headers: { "x-cron-secret": "fixture-" + name },
    }));
    const result = await response.json();
    if (!response.ok || !result.ok) throw new Error(name + " failed");
    if (name === "message-push" && response.headers.get("x-hometree-task") !== name + "-" + mode) {
      throw new Error("Wrong task attribution");
    }
    return result;
  };
}
