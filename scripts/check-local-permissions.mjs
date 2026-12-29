import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { buildSystemHealthReport } from "../lib/admin/systemHealth.ts";

// This is a local pre-release check. Do not accept a database URL, a Docker
// context, project credentials or caller-supplied SQL. Never bootstrap a DB.
const container = "supabase_db_runtime";
const requiredCases = [
  "legacy_family_creation_not_public",
  "five_active_identities_validate_as_anon",
  ...[1, 2, 3, 4, 5].flatMap(id => [
    `whisper_and_private_schedule_identity_${id}`,
    `collaboration_audio_comment_identity_${id}`,
  ]),
  "anon_direct_message_table_denied",
  "message_and_context_media_recipient_sources",
  "removed_member_old_token_and_message_reads_denied",
  "removed_member_send_denied",
  "removed_member_schedule_read_denied",
  "removed_member_schedule_write_denied",
];

class CheckFailure extends Error {}

function docker(args, input) {
  const result = spawnSync("docker", ["--host", "unix:///var/run/docker.sock", ...args], {
    env: { PATH: process.env.PATH },
    encoding: "utf8", input, timeout: 60_000, maxBuffer: 8 * 1024 * 1024,
  });
  if (result.error || result.status !== 0) {
    // A provider / SQL error may contain detail about private rows.
    throw new CheckFailure("Local Docker or SQL check failed. Verify the isolated Supabase runtime and its schema.");
  }
  return result.stdout.trim();
}

function query(sql) {
  return docker(["exec", "-i", container, "psql", "-XqAt", "-v", "ON_ERROR_STOP=1",
    "-v", "VERBOSITY=terse", "-h", "/var/run/postgresql", "-U", "postgres", "-d", "postgres", "-f", "-"], sql);
}

function checkPermissions() {
  const identity = docker(["inspect", "--type", "container", "--format",
    '{{index .Config.Labels "com.supabase.cli.project"}} {{.State.Running}} {{.Config.Image}}', container]);
  if (!/^runtime true (?:docker\.io\/)?supabase\/postgres:[\w.-]+$/.test(identity) ||
      query("select current_database() = 'postgres' and inet_server_addr() is null;") !== "t") {
    throw new CheckFailure("Expected the isolated local Supabase runtime on a Unix socket.");
  }
  const raw = query("begin read only; select public.get_system_health_catalog()::jsonb; rollback;");
  const catalog = JSON.parse(raw);
  // The local SQL connection cannot attest to production secrets or the
  // PostgREST cache. Those remain explicit release requirements.
  const groups = buildSystemHealthReport(catalog).groups
    .filter(group => group.id !== "secrets" && group.id !== "schema-cache");
  for (const id of ["rpc", "youth-safety", "legacy-family-creation", "realtime", "message-privacy", "rls", "storage", "migrations"]) {
    if (!groups.some(group => group.id === id && group.checks.length)) {
      throw new CheckFailure(`Missing local database checks: ${id}`);
    }
  }
  const checks = groups.flatMap(group => group.checks);
  const errors = checks.filter(check => check.status !== "pass" && check.status !== "info");
  console.log("Local database controls:", checks.length, "failures or warnings:", errors.length);
  if (errors.length) {
    const affected = groups.filter(group => group.checks.some(check => errors.includes(check)));
    throw new CheckFailure("Resolve local database health checks before release: " +
      affected.map(group => group.id).join(", "));
  }

  const matrix = readFileSync(new URL("../tests/database/permission-matrix.sql", import.meta.url), "utf8");
  const result = JSON.parse(query("begin;\n" + matrix + "\nrollback;"));
  if (result.passed !== true || result.actual_rpc_role !== "anon" ||
      result.fixtures_rolled_back !== true || result.storage_objects_created !== 0 ||
      !Array.isArray(result.cases) || result.cases.length !== result.case_count ||
      new Set(result.cases).size !== result.case_count || !requiredCases.every(name => result.cases.includes(name))) {
    throw new CheckFailure("Incomplete local permission or rollback evidence.");
  }
  console.log("Local permission cases passed:", result.case_count, "fixtures rolled back.");
  const notes = readFileSync(new URL("../tests/database/notes.sql", import.meta.url), "utf8");
  query(notes); // This matrix owns its own transaction and final rollback.
  console.log("Notes permissions and delivery passed, fixtures rolled back.");
  query(readFileSync(new URL("../tests/database/youth-safety.sql", import.meta.url), "utf8"));
  console.log("Guardian invitations and member privacy passed, fixtures rolled back.");
}

try {
  checkPermissions();
} catch (error) {
  console.error(error instanceof CheckFailure ? error.message : "Invalid local permission result.");
  process.exitCode = 1;
}
