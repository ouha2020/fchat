-- Family Chat / private beta. No birth dates, identity documents or guardian
-- details in family_members (published to Realtime), messages or notifications.
create table if not exists public.guardian_invites (
  family_id uuid primary key references public.families on delete cascade,
  issuer_id uuid not null references public.family_members on delete cascade,
  owner_id uuid not null references auth.users on delete cascade,
  code_hash text not null unique,
  nickname_hash text not null,
  approved_at timestamptz not null default now(),
  expires_at timestamptz not null,
  policy_version text not null
);
create table if not exists public.member_consents (
  member_id uuid primary key references public.family_members on delete cascade,
  age_band text not null check (age_band in ('adult','teen')),
  policy_version text not null,
  accepted_at timestamptz not null default now(),
  guardian_id uuid references public.family_members on delete set null,
  guardian_approved_at timestamptz,
  withdrawn_at timestamptz,
  check ((age_band='teen') = (guardian_approved_at is not null))
);
create table if not exists public.member_privacy_requests (
  member_id uuid primary key references public.family_members on delete cascade,
  requested_at timestamptz default now(),
  resolved_at timestamptz,
  withdrawn_at timestamptz,
  check (requested_at is not null or withdrawn_at is not null)
);
alter table public.guardian_invites enable row level security;
alter table public.member_consents enable row level security;
alter table public.member_privacy_requests enable row level security;
revoke all on public.guardian_invites,public.member_consents,public.member_privacy_requests
  from public,anon,authenticated;
grant select,update on public.member_privacy_requests to service_role;

-- The regular invitation is for self-declared adults only. The guardian gives
-- the child only the one-time code, never the family's reusable invitation.
create or replace function public.guardian_invite(
  p_member_id uuid, p_member_token text, p_nickname text, p_policy_version text, p_cancel boolean
) returns text language plpgsql security definer set search_path = public, extensions
as $$
#variable_conflict use_column
declare
  f families%rowtype;
  pin text;
  name text := trim(p_nickname);
begin
  select fam.* into f from families fam join family_members m on m.family_id=fam.id
    where m.id=p_member_id and m.status='active' and m.is_admin
      and m.user_id=auth.uid() and fam.owner_user_id=auth.uid()
      and nullif(trim(p_member_token),'') is not null
      and m.member_token_hash=hash_secret(p_member_token)
    for update of fam,m;
  if not found then raise exception 'owner_required'; end if;
  delete from guardian_invites where family_id=f.id;
  if p_cancel is true then return null; end if;
  if p_cancel is null or p_policy_version is distinct from 'family-safety-v1' then
    raise exception 'consent_required';
  end if;
  if f.is_disabled or not f.join_enabled or f.code_expires_at<=now() then raise exception 'join_disabled'; end if;
  if name is null or length(name) not between 1 and 20 then raise exception 'nickname_required'; end if;
  if exists(select 1 from family_members where family_id=f.id and nickname=name) then
    raise exception 'nickname_taken';
  end if;
  -- 12 uniformly random base32 characters. One pending invitation per family.
  loop
    select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789',
      (get_byte(gen_random_bytes(1),0) % 32)+1,1),'') into pin from generate_series(1,12);
    exit when not exists(select 1 from families where family_code=pin);
  end loop;
  insert into guardian_invites(family_id,issuer_id,owner_id,code_hash,nickname_hash,expires_at,policy_version)
    values(f.id,p_member_id,auth.uid(),hash_secret(pin),hash_secret(pin||name),now()+interval '15 minutes',p_policy_version);
  return pin;
end $$;
revoke all on function public.guardian_invite(uuid,text,text,text,boolean) from public,anon,authenticated;
grant execute on function public.guardian_invite(uuid,text,text,text,boolean) to authenticated;

create or replace function public.expire_guardian_invite()
returns trigger language plpgsql security definer set search_path = public, extensions
as $$
begin
  delete from guardian_invites where family_id=old.id;
  return new;
end $$;
revoke all on function public.expire_guardian_invite() from public,anon,authenticated;
drop trigger if exists expire_guardian_invite on public.families;
create trigger expire_guardian_invite after update of family_code,join_enabled,owner_user_id,is_disabled on public.families
  for each row when (old.family_code is distinct from new.family_code or not new.join_enabled or new.is_disabled
    or old.owner_user_id is distinct from new.owner_user_id) execute function public.expire_guardian_invite();

-- Retain the existing join implementation inside the checked transaction only.
-- Close obsolete overloads too, including installations with older grant order.
do $$
declare legacy regprocedure;
begin
  for legacy in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in ('join_family','rejoin_family_member')
  loop
    execute format('revoke execute on function %s from public,anon,authenticated',legacy);
  end loop;
end $$;

create or replace function public.join_family_with_consent(
  p_family_code text, p_nickname text, p_role text, p_device_id text,
  p_age_band text, p_policy_version text
) returns jsonb language plpgsql security definer set search_path = public, extensions
as $$
#variable_conflict use_column
declare
  ip text := assert_join_rate_limit();
  code text := upper(trim(p_family_code));
  name text := trim(p_nickname);
  f families%rowtype;
  invite guardian_invites%rowtype;
  joined record;
begin
  if p_policy_version is distinct from 'family-safety-v1' or p_age_band is null
      or p_age_band not in ('adult','teen') then raise exception 'consent_required'; end if;
  if length(code)>12 or length(coalesce(p_device_id,''))>128 then raise exception 'invalid_family_code'; end if;
  if p_role is null or p_role not in ('father','mother','child') then raise exception 'invalid_role'; end if;
  if name is null or length(name) not between 1 and 20 then raise exception 'nickname_required'; end if;
  if p_age_band='teen' then
    -- Lock in the same order as issuance and code rotation. Re-read after
    -- acquiring the family lock so a second concurrent redemption cannot win.
    select * into f from families where id=(select family_id from guardian_invites
      where code_hash=hash_secret(code)) for update;
    select i.* into invite from guardian_invites i join family_members m on m.id=i.issuer_id
      where i.family_id=f.id and i.code_hash=hash_secret(code)
        and i.nickname_hash=hash_secret(code||name) and i.policy_version=p_policy_version
        and i.expires_at>clock_timestamp() and i.owner_id=f.owner_user_id
        and m.family_id=f.id and m.user_id=i.owner_id and m.status='active' and m.is_admin
      for update of i,m;
    if not found or f.is_disabled or not f.join_enabled or f.code_expires_at<=now() then
      -- Return a denial instead of rolling back the failed-attempt counter.
      perform record_join_attempt(ip,null,false);
      return jsonb_build_object('error','guardian_code_invalid');
    end if;
    delete from guardian_invites where family_id=f.id;
  else
    select * into f from families where family_code=code for update;
    if not found or f.is_disabled or f.code_expires_at<=now() then
      perform record_join_attempt(ip,null,false);
      return jsonb_build_object('error','invalid_family_code');
    end if;
  end if;
  select * into strict joined from public.join_family(f.family_code,name,p_role,p_device_id);
  insert into member_consents(member_id,age_band,policy_version,guardian_id,guardian_approved_at)
    values(joined.member_id,p_age_band,p_policy_version,invite.issuer_id,invite.approved_at);
  return to_jsonb(joined)||jsonb_build_object('family_code','');
end $$;
revoke all on function public.join_family_with_consent(text,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.join_family_with_consent(text,text,text,text,text,text) to anon,authenticated;

-- Never let the creator's nickname-recovery flow mint a child's credentials.
-- Revocation by removal, or a member leaving, is final for that identity.
create or replace function public.protect_member_consent()
returns trigger language plpgsql security definer set search_path = public, extensions
as $$
declare protected boolean;
begin
  select exists(select 1 from member_consents where member_id=old.id and age_band='teen')
    or exists(select 1 from member_privacy_requests where member_id=old.id
      and (withdrawn_at is not null or resolved_at is null))
    into protected;
  if protected and new.status='active' and (old.status<>'active'
     or new.member_token_hash is distinct from old.member_token_hash
     or new.access_token_hash is distinct from old.access_token_hash) and old.user_id is null then
    raise exception 'protected_identity';
  end if;
  if old.status='active' and new.status='removed' then
    update member_consents set withdrawn_at=now() where member_id=old.id and withdrawn_at is null;
    update push_subscriptions set enabled=false, updated_at=now() where member_id=old.id and enabled;
    delete from guardian_invites where issuer_id=old.id;
  end if;
  return new;
end $$;
revoke all on function public.protect_member_consent() from public,anon,authenticated;
drop trigger if exists protect_member_consent on public.family_members;
create trigger protect_member_consent before update of status,member_token_hash,access_token_hash on public.family_members
  for each row execute function public.protect_member_consent();

-- No access to another member's age or requests. Older unclassified members
-- get the same send confirmation as teens without assigning them an age.
create or replace function public.member_privacy(
  p_member_id uuid, p_member_token text, p_action text
) returns jsonb language plpgsql security definer set search_path = public, extensions
as $$
#variable_conflict use_column
declare
  m family_members%rowtype;
begin
  select * into m from family_members where id=p_member_id and status='active'
    and nullif(trim(p_member_token),'') is not null
    and (member_token_hash=hash_secret(p_member_token) or access_token_hash=hash_secret(p_member_token)) for update;
  if not found then raise exception 'unauthorized'; end if;
  if p_action='request_deletion' then
    insert into member_privacy_requests(member_id) values(m.id)
      on conflict (member_id) do update set requested_at=now(),resolved_at=null
        where member_privacy_requests.resolved_at is not null;
  elsif p_action='withdraw' then
    if m.is_admin or m.user_id is not null then raise exception 'not_allowed'; end if;
    -- Record a voluntary exit even for members from before age bands. Do not
    -- turn an exit into a deletion request, or discard an existing request.
    insert into member_privacy_requests(member_id,requested_at,withdrawn_at) values(m.id,null,now())
      on conflict (member_id) do update set withdrawn_at=now();
    update family_members set status='removed',updated_at=now() where id=m.id;
    return jsonb_build_object('withdrawn',true);
  elsif p_action is distinct from 'status' then raise exception 'not_allowed';
  end if;
  return jsonb_build_object('pending',exists(select 1 from member_privacy_requests
      where member_id=m.id and requested_at is not null and resolved_at is null),
    'confirmMedia',not exists(select 1 from member_consents where member_id=m.id and age_band='adult'));
end $$;
revoke all on function public.member_privacy(uuid,text,text) from public,anon,authenticated;
grant execute on function public.member_privacy(uuid,text,text) to anon,authenticated;

-- Only the administrator needs the reusable code for invitations. Preserve
-- validate_member's signature and token checks across subsequent reloads.
create or replace function validate_member(
  p_member_id uuid,
  p_member_token text,
  p_device_id text default null
)
returns table (
  member_id uuid,
  family_id uuid,
  family_name text,
  family_code text,
  nickname text,
  role text,
  is_admin boolean,
  device_id text
)
security definer
set search_path = public, extensions
language plpgsql
as $$
#variable_conflict use_column
begin
  update family_members fm
     set last_active_at = now(),
         last_seen_at = now(),
         device_id = coalesce(nullif(trim(coalesce(p_device_id, '')), ''), fm.device_id),
         updated_at = now()
   where fm.id = p_member_id
     and fm.status = 'active'
     and (
       fm.access_token_hash = hash_secret(p_member_token)
       or fm.member_token_hash = hash_secret(p_member_token)
     );

  return query
  select fm.id,
         f.id,
         f.name,
         case when fm.is_admin then f.family_code else '' end,
         fm.nickname,
         fm.role,
         fm.is_admin,
         fm.device_id
    from family_members fm
    join families f on f.id = fm.family_id
   where fm.id = p_member_id
     and fm.status = 'active'
     and (
       fm.access_token_hash = hash_secret(p_member_token)
       or fm.member_token_hash = hash_secret(p_member_token)
     );
end;
$$;

create or replace function get_family_settings_for_member(
  p_member_id uuid,
  p_member_token text
)
returns table (
  family_id uuid,
  family_name text,
  family_code text,
  join_enabled boolean,
  code_updated_at timestamptz,
  code_expires_at timestamptz
)
security definer
set search_path = public, extensions
language plpgsql
as $$
#variable_conflict use_column
declare
  v_member record;
begin
  select * into v_member from current_member_from_token(p_member_id, p_member_token);
  if not found then
    raise exception 'unauthorized';
  end if;

  return query
  select f.id, f.name, case when v_member.is_admin then f.family_code else '' end, f.join_enabled, f.code_updated_at, f.code_expires_at
    from families f
   where f.id = v_member.family_id;
end;
$$;

grant execute on function validate_member(uuid,text,text),get_family_settings_for_member(uuid,text) to anon,authenticated;

insert into public.app_schema_migrations(version,name,description)
values ('20261229_youth_safety','youth_safety','Verified creator invitations, versioned age bands and private deletion requests')
on conflict (version) do nothing;
notify pgrst, 'reload schema';
