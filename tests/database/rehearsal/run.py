"""Local only. Never takes a target, URL, token, host folder or backup as input."""
from datetime import datetime, timezone
import hashlib
from pathlib import Path
import subprocess as sp
import tarfile
import tempfile
from time import monotonic, sleep

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
IMAGE = "supabase/postgres:17.11.0.019"
LOGIN = ["-h", "/tmp", "-U", "postgres", "-d", "postgres"]
PSQL = ["psql", *LOGIN, "-XqAt", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=terse"]
INIT = """export PGDATA=/tmp/isolated-db
initdb -D "$PGDATA" -U postgres --no-locale --encoding=UTF8 --auth-local=trust --auth-host=reject >/dev/null
exec postgres -D "$PGDATA" -k /tmp -c listen_addresses="" -c shared_preload_libraries=pg_cron,pg_net \
 -c cron.database_name=postgres -c cron.launch_active_jobs=off -c wal_level=logical \
 -c log_min_error_statement=panic -c log_error_verbosity=terse"""
containers = []


def run(*cmd, data=None, expect_failure=False):
    # Never emit SQL data, credentials, object names, or unfiltered error details.
    result = sp.run(cmd, input=data, cwd=ROOT, capture_output=True)
    if expect_failure:
        if not result.returncode or b"division by zero" not in result.stderr:
            raise RuntimeError("Rollback injection did not fire")
    elif result.returncode:
        line = next((s for s in result.stderr.splitlines() if b"ERROR:" in s), b"")
        safe = line.split(b"ERROR:")[0].decode() if line.startswith(b"psql:<stdin>") else ""
        raise RuntimeError(f"offline step failed ({cmd[0]}, {safe})")
    return result.stdout


def sql(db, body, **kwargs):
    return run("docker", "exec", "-i", db, *PSQL, "-f", "-", data=body.encode(), **kwargs).decode().strip()


def start():
    db = run("docker", "run", "--rm", "-d", "--network", "none", "--pull=never", "--no-healthcheck",
             "--user", "postgres", "--entrypoint", "/bin/bash", IMAGE, "-ec", INIT).decode().strip()
    containers.append(db)
    if run("docker", "inspect", "--format", "{{.HostConfig.NetworkMode}}", db).strip() != b"none":
        raise RuntimeError("network isolation required")
    for _ in range(60):
        if not sp.run(["docker", "exec", db, "pg_isready", *LOGIN], capture_output=True).returncode:
            break
        sleep(0.5)
    sql(db, "create role anon; create role authenticated; create role service_role bypassrls;"
            "alter role postgres set search_path=public,extensions;")
    return db


def validate(db):
    sql(db, (HERE / "verify.sql").read_text())
    for title in ("permission-matrix", "youth-safety", "notes"):
        sql(db, (HERE.parent / (title + ".sql")).read_text())
        print(title, "pass")
    catalog = sql(db, "select public.get_system_health_catalog()::jsonb;")
    check = """
      import {buildSystemHealthReport} from './lib/admin/systemHealth.ts';
      import {readFileSync} from 'node:fs';
      const groups = buildSystemHealthReport(JSON.parse(readFileSync(0,'utf8'))).groups
        .filter(g => !['secrets','schema-cache'].includes(g.id));
      const checks = groups.flatMap(g => g.checks);
      if (!checks.length || checks.some(c => !['pass','info'].includes(c.status))) process.exit(1);
      console.log(checks.length,'local catalog checks clear');
    """
    print(run("node", "--experimental-strip-types", "--input-type=module", "-e", check,
              data=catalog.encode()).decode().strip())


def paths(db):
    files = sql(db, "select bucket_id||'/'||name from storage.objects order by 1;").splitlines()
    if len(files) != 7 or any(Path(f).is_absolute() or ".." in Path(f).parts or
                              Path(f).suffix not in (".webm", ".png") for f in files):
        raise RuntimeError("invalid synthetic object manifest")
    return files


def digest(file):
    return hashlib.sha256(file.read_bytes()).digest()


def exercise(tmp):
    src, dest = start(), start()
    base = run("node", "tests/database/rehearsal/render.mjs").decode()
    sql(src, "begin;\n" + base + "\ncommit;")
    upgrade = (ROOT / "supabase/migrations/20261229_youth_safety.sql").read_text()
    before = "begin;\n" + (HERE / "legacy.sql").read_text() + upgrade + "\n"
    sql(src, before + "select 1/0;", expect_failure=True)
    if sql(src, "select to_regclass('public.guardian_invites') is null and not exists(select from "
                "app_schema_migrations where version='20261229_youth_safety') and not exists(select from families);") != "t":
        raise RuntimeError("rollback incomplete")
    sql(src, before + (HERE / "check-legacy.sql").read_text() + "\nrollback;")
    sql(src, "begin;\n" + upgrade + "\ncommit;")
    guard = (ROOT / "supabase/migrations/20261230_member_table_privileges.sql").read_text()
    # Rehearse an older bootstrap's default grants in the empty, offline cluster.
    sql(src, """begin;
      grant select on public.family_members to anon, authenticated, service_role;
      create policy "members are readable by anon" on public.family_members for select
        to anon, authenticated using (true);
    """ + guard + "\n" + guard + """
      do $$ begin
        if not has_table_privilege('service_role','public.family_members','SELECT') then
          raise exception 'service access removed';
        end if;
      end $$;
      commit;""")
    print("rollback, legacy session and incremental upgrade pass")
    sql(src, (HERE / "seed.sql").read_text())
    validate(src)
    files = paths(src)
    original, restored = tmp / "source", tmp / "target"
    for i, name in enumerate(files):
        file = original / name
        file.parent.mkdir(parents=True, exist_ok=True)
        args = (["-i", "color=c=0x22334" + str(i) + ":s=64x64", "-frames:v", "1", "-threads", "1"]
                if name.endswith(".png") else ["-i", f"sine=frequency={400+10*i}", "-t", "1", "-c:a", "libopus"])
        run("ffmpeg", "-v", "error", "-f", "lavfi", *args, file)
    baseline = {name: digest(original / name) for name in files}
    # No writers. Two independent artifacts with a common quiescent reference point.
    print("snapshot UTC", datetime.now(timezone.utc).isoformat(timespec="seconds"))
    backup = run("docker", "exec", src, "pg_dump", *LOGIN, "-Fc")
    with tarfile.open(tmp / "objects.tar", "w") as tar:
        for name in files:
            tar.add(original / name, arcname=name)
    started = monotonic()
    run("docker", "exec", "-i", dest, "pg_restore", *LOGIN, "--exit-on-error", data=backup)
    if paths(dest) != files or any((restored / name).exists() for name in files):
        raise RuntimeError("expected metadata only")
    print("database restore seconds", round(monotonic() - started, 2), "metadata 7, files 0")
    with tarfile.open(tmp / "objects.tar") as tar:
        tar.extractall(restored, filter="data")
    for name in paths(dest):
        file = restored / name
        if digest(file) != baseline[name]:
            raise RuntimeError("byte mismatch")
        run("ffmpeg", "-v", "error", "-xerror", "-i", file, "-f", "null", "-")
    print("restored and decoded 4 images and 3 recordings, elapsed seconds", round(monotonic() - started, 2))
    validate(dest)
    print("five identities, request handling and visibility checked before and after restore")
    print("end to end restore + verification seconds", round(monotonic() - started, 2))


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as folder:
        try:
            exercise(Path(folder))
        finally:
            for instance in reversed(containers):
                sp.run(["docker", "stop", "-t", "2", instance], capture_output=True)
