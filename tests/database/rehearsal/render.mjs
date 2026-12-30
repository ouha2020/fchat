// Offline, empty scratch cluster only. Never connect to a Supabase project.
// Emits SQL to stdout. The caller must supply a transaction and ON_ERROR_STOP.
import { readFileSync } from "node:fs";
const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const snapshot = read("../../../supabase/schema.sql");
const prefix = snapshot.split(/^-- 20260525_member_avatar_in_chat\b/m);
const rls = snapshot.match(/^alter table families +enable row level security;[\s\S]*?^alter table user_presence enable row level security;/m);
const parts = read("order.txt").trim().split(/\r?\n/);
const memberAccess = parts.pop();
const youth = parts.pop();
if (prefix.length < 2 || !rls || youth !== "20261229_youth_safety.sql" || new Set(parts).size !== parts.length) {
  throw new Error("Review historical bootstrap boundaries");
}
const upgrade = read("../../../supabase/migrations/" + youth);
if (!snapshot.trimEnd().endsWith(upgrade.trim())) throw new Error("Youth migration and snapshot tail differ");
if (memberAccess !== "20261230_member_table_privileges.sql" ||
    !snapshot.includes(read("../../../supabase/migrations/" + memberAccess).trim()) ||
    /create policy "members are readable by anon"/i.test(snapshot)) {
  throw new Error("Member access migration and snapshot differ");
}
const sql = [
  "do $$ begin if inet_server_addr() is not null or current_setting('cron.launch_active_jobs',true) is distinct from 'off' or to_regclass('auth.users') is not null or to_regclass('public.families') is not null then raise exception 'Requires an empty offline test cluster with cron disabled'; end if; end $$;",
  read("platform.sql"),
  "create schema supabase_migrations; create table supabase_migrations.schema_migrations(version text, name text);",
  prefix[0],
];
for (const part of parts) {
  const match = /^(\d+)_([a-z0-9_]+)\.sql$/.exec(part);
  if (!match) throw new Error("Invalid local manifest");
  const [, version, name] = match;
  sql.push(read("../../../supabase/migrations/" + part));
  // Emulate the CLI journal only for a script executed in this same transaction.
  sql.push("insert into supabase_migrations.schema_migrations values ('" + version + "','" + name + "');");
  if (name === "important_notifications") sql.push(rls[0]);
}
console.log(sql.join("\n"));
