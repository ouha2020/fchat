-- Aggregate metadata only. No application rows, credentials, queue entries or message content.
-- Run with an authorized read-only role. Record results in the private acceptance log.
with wanted(signature, allow_guest) as (
  values ('public.guardian_invite(uuid,text,text,text,boolean)',false),
         ('public.join_family_with_consent(text,text,text,text,text,text)',true),
         ('public.member_privacy(uuid,text,text)',true)
), funcs as (
  select p.oid,w.allow_guest,p.prosecdef,p.proconfig from wanted w join pg_proc p on p.oid=to_regprocedure(w.signature)
), protected as (
  select c.oid,c.relname,c.relrowsecurity from pg_class c
  where c.relnamespace='public'::regnamespace and c.relkind='r'
    and c.relname in ('guardian_invites','member_consents','member_privacy_requests')
)
select
  (select count(*) from funcs) as rpc_present,
  (select count(*) from funcs where prosecdef and array_to_string(proconfig,',') like '%search_path=public, extensions%'
   and has_function_privilege('authenticated',oid,'execute')
   and has_function_privilege('anon',oid,'execute')=allow_guest) as rpc_roles_ok,
  (select count(*) from protected) as protected_tables,
  (select count(*) from protected where relrowsecurity and
   not has_table_privilege('anon',oid,'select,insert,update,delete,truncate,references,trigger') and
   not has_table_privilege('authenticated',oid,'select,insert,update,delete,truncate,references,trigger')) as rls_closed,
  (select count(*) from pg_publication_tables where pubname='supabase_realtime'
   and schemaname='public' and tablename in (select relname from protected)) as published,
  (select count(*) from pg_trigger where not tgisinternal and tgenabled in ('O','A')
   and ((tgrelid='public.families'::regclass and tgname='expire_guardian_invite'
         and tgfoid=to_regprocedure('public.expire_guardian_invite()'))
     or (tgrelid='public.family_members'::regclass and tgname='protect_member_consent'
         and tgfoid=to_regprocedure('public.protect_member_consent()')))) as active_triggers,
  (select count(*) from pg_proc where pronamespace='public'::regnamespace and proname in ('join_family','rejoin_family_member')
   and (has_function_privilege('anon',oid,'execute') or has_function_privilege('authenticated',oid,'execute'))) as old_entry_grants,
  (select count(*) from public.app_schema_migrations where version='20261229_youth_safety') as recorded,
  (select count(*) from pg_proc where pronamespace='public'::regnamespace
   and proname in ('validate_member','get_family_settings_for_member')
   and prosrc ilike '%case when%is_admin%family_code%else%') as masked_readers,
  (select count(*) from pg_proc where pronamespace='public'::regnamespace and proname in ('guardian_invite','join_family_with_consent','member_privacy')
   and oid not in (select oid from funcs)) as unexpected_overloads;
