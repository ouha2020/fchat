-- Isolated Postgres only. All identities and content are synthetic.
begin;
do $test$
declare
  f uuid:=gen_random_uuid();
  other uuid:=gen_random_uuid();
  owner_user uuid:=gen_random_uuid();
  parent uuid:=gen_random_uuid();
  parent_token text:=gen_random_uuid()::text;
  code text:=upper(left(replace(gen_random_uuid()::text,'-',''),8));
  pin text;
  pin_old text;
  member uuid;
  token text;
  payload jsonb;
  removed jsonb;
  age text;
  t text;
  denied boolean;
begin
  foreach t in array array['guardian_invites','member_consents','member_privacy_requests'] loop
    if has_table_privilege('anon','public.'||t,'SELECT,INSERT,UPDATE,DELETE')
        or has_table_privilege('authenticated','public.'||t,'SELECT,INSERT,UPDATE,DELETE')
        or exists(select 1 from pg_publication_tables where schemaname='public'
          and tablename=t and pubname='supabase_realtime') then raise exception 'unsafe_table'; end if;
  end loop;
  if exists(select 1 from pg_proc p where pronamespace='public'::regnamespace
      and proname in ('join_family','rejoin_family_member')
      and (has_function_privilege('anon',p.oid,'EXECUTE') or has_function_privilege('authenticated',p.oid,'EXECUTE')))
      or has_function_privilege('anon','public.guardian_invite(uuid,text,text,text,boolean)','EXECUTE') then
    raise exception 'unsafe_entrypoint';
  end if;
  insert into auth.users(id) values(owner_user);
  insert into families(id,owner_user_id,name,family_code,admin_password_hash)
    values(f,owner_user,'Synthetic',code,hash_secret('synthetic'));
  insert into family_members(id,family_id,nickname,user_id,role,member_token_hash,access_token_hash,is_admin)
    values(parent,f,'Creator',owner_user,'child',hash_secret(parent_token),hash_secret(parent_token),true);

  perform set_config('request.jwt.claim.sub',other::text,true);
  set local role authenticated;
  denied:=false;
  begin
    perform guardian_invite(parent,parent_token,'Teen','family-safety-v1',false);
  exception when others then denied:=sqlerrm='owner_required'; end;
  if not denied then raise exception 'wrong_owner'; end if;
  perform set_config('request.jwt.claim.sub',owner_user::text,true);
  denied:=false;
  begin
    perform guardian_invite(parent,gen_random_uuid()::text,'Teen','family-safety-v1',false);
  exception when others then denied:=sqlerrm='owner_required'; end;
  if not denied then raise exception 'wrong_member_token'; end if;
  denied:=false;
  begin
    perform guardian_invite(parent,parent_token,'Teen',null,false);
  exception when others then denied:=sqlerrm='consent_required'; end;
  if not denied then raise exception 'missing_consent'; end if;
  pin_old:=guardian_invite(parent,parent_token,'Teen','family-safety-v1',false);
  perform guardian_invite(parent,parent_token,null,'family-safety-v1',true);
  reset role;
  if exists(select 1 from guardian_invites where family_id=f) then raise exception 'not_cancelled'; end if;

  set local role authenticated;
  pin_old:=guardian_invite(parent,parent_token,'Teen','family-safety-v1',false);
  reset role;
  update families set join_enabled=false where id=f;
  if exists(select 1 from guardian_invites where family_id=f) then raise exception 'not_closed'; end if;
  update families set join_enabled=true where id=f;
  set local role authenticated;
  pin_old:=guardian_invite(parent,parent_token,'Teen','family-safety-v1',false);
  reset role;
  update families set is_disabled=true where id=f;
  if exists(select 1 from guardian_invites where family_id=f) then raise exception 'not_disabled'; end if;
  update families set is_disabled=false where id=f;
  perform guardian_invite(parent,parent_token,'Teen','family-safety-v1',false);
  update families set family_code=upper(left(replace(gen_random_uuid()::text,'-',''),8)) where id=f returning family_code into code;
  if exists(select 1 from guardian_invites where family_id=f) then raise exception 'not_rotated'; end if;
  pin_old:=guardian_invite(parent,parent_token,'Teen','family-safety-v1',false);
  update guardian_invites set expires_at=now()-interval '1 minute' where family_id=f;
  set local role anon;
  if (join_family_with_consent(pin_old,'Teen','mother',null,'teen','family-safety-v1')->>'error')
    is distinct from 'guardian_code_invalid' then raise exception 'expired'; end if;
  set local role authenticated;
  pin_old:=guardian_invite(parent,parent_token,'Teen','family-safety-v1',false);
  pin:=guardian_invite(parent,parent_token,'Teen','family-safety-v1',false);
  if pin is null or length(pin)<>12 then raise exception 'bad_pin'; end if;
  set local role anon;
  foreach age in array array['under12','',null,'unknown'] loop
    denied:=false;
    begin
      perform join_family_with_consent(code,'New','father',null,age,'family-safety-v1');
    exception when others then denied:=sqlerrm='consent_required'; end;
    if not denied then raise exception 'age_accepted'; end if;
  end loop;
  denied:=false;
  begin
    perform join_family_with_consent(code,'New','father',null,'adult','old');
  exception when others then denied:=sqlerrm='consent_required'; end;
  if not denied then raise exception 'stale_version'; end if;
  foreach t in array array[pin_old,code] loop
    if (join_family_with_consent(t,'Teen','father',null,'teen','family-safety-v1')->>'error')
      is distinct from 'guardian_code_invalid' then raise exception 'bad_credential_accepted'; end if;
  end loop;
  if (join_family_with_consent(pin,'Someone else','father',null,'teen','family-safety-v1')->>'error')
    is distinct from 'guardian_code_invalid' then raise exception 'wrong_nickname'; end if;

  payload:=join_family_with_consent(code,'Adult','child',null,'adult','family-safety-v1');
  if (member_privacy((payload->>'member_id')::uuid,payload->>'member_token','status')->>'confirmMedia')
    is distinct from 'false' then raise exception 'role_is_not_age'; end if;
  -- Unclassified members get protective defaults. Voluntary departure must
  -- not enroll them into deletion processing or allow a nickname takeover.
  member:=(payload->>'member_id')::uuid;
  token:=payload->>'member_token';
  reset role;
  delete from member_consents where member_id=member;
  set local role anon;
  if (member_privacy(member,token,'status')->>'confirmMedia') is distinct from 'true' then
    raise exception 'unclassified'; end if;
  perform member_privacy(member,token,'withdraw');
  reset role;
  if not exists(select 1 from member_privacy_requests where member_id=member and requested_at is null
      and withdrawn_at is not null) then raise exception 'withdrawal_is_not_deletion'; end if;
  denied:=false;
  begin
    update family_members set status='active' where id=member;
  exception when others then denied:=sqlerrm='protected_identity'; end;
  if not denied then raise exception 'legacy_reactivated'; end if;
  set local role anon;
  payload:=join_family_with_consent(pin,'Teen','father',null,'teen','family-safety-v1');
  member:=(payload->>'member_id')::uuid;
  token:=payload->>'member_token';
  if member is null or payload->>'family_code' is distinct from '' or payload->>'is_admin' is distinct from 'false'
      or (select family_code from validate_member(member,token,null)) is distinct from ''
      or (select family_code from get_family_settings_for_member(member,token)) is distinct from ''
      or (select family_code from validate_member(parent,parent_token,null)) is distinct from code
      or (member_privacy(member,token,'status')->>'confirmMedia') is distinct from 'true' then
    raise exception 'unexpected_member_response';
  end if;
  reset role;
  if exists(select 1 from guardian_invites where family_id=f) then raise exception 'not_consumed'; end if;
  -- Removing a child revokes consent without impersonating the child
  -- or creating a deletion request on their behalf.
  set local role authenticated;
  pin_old:=guardian_invite(parent,parent_token,'Second','family-safety-v1',false);
  set local role anon;
  removed:=join_family_with_consent(pin_old,'Second','child',null,'teen','family-safety-v1');
  reset role;
  update family_members set status='removed' where id=(removed->>'member_id')::uuid;
  if not exists(select 1 from member_consents where member_id=(removed->>'member_id')::uuid
      and withdrawn_at is not null)
    or exists(select 1 from member_privacy_requests where member_id=(removed->>'member_id')::uuid)
    or exists(select 1 from validate_member((removed->>'member_id')::uuid,removed->>'member_token',null)) then
    raise exception 'guardian_withdrawal';
  end if;
  set local role anon;
  if (join_family_with_consent(pin,'Teen','child',null,'teen','family-safety-v1')->>'error')
    is distinct from 'guardian_code_invalid' then raise exception 'replay'; end if;
  reset role;
  if not exists(select 1 from member_consents where member_id=member and guardian_id=parent and age_band='teen'
      and guardian_approved_at is not null and withdrawn_at is null) then raise exception 'missing_receipt'; end if;
  denied:=false;
  begin
    update family_members set member_token_hash=hash_secret('different') where id=member;
  exception when others then denied:=sqlerrm='protected_identity'; end;
  if not denied then raise exception 'takeover'; end if;
  insert into push_subscriptions(family_id,member_id,endpoint,p256dh,auth)
    values(f,member,'https://example.invalid/synthetic','synthetic','synthetic');
  set local role anon;
  denied:=false;
  begin
    perform member_privacy(member,parent_token,'request_deletion');
  exception when others then denied:=sqlerrm='unauthorized'; end;
  if not denied then raise exception 'third_party_request'; end if;
  denied:=false;
  begin
    perform member_privacy(parent,parent_token,'withdraw');
  exception when others then denied:=sqlerrm='not_allowed'; end;
  if not denied then raise exception 'owner_exit'; end if;
  perform member_privacy(member,token,'request_deletion');
  perform member_privacy(member,token,'request_deletion');
  if (member_privacy(member,token,'status')->>'pending') is distinct from 'true' then
    raise exception 'missing_request';
  end if;
  perform member_privacy(member,token,'withdraw');
  if exists(select 1 from validate_member(member,token,null)) then raise exception 'old_token_valid'; end if;
  reset role;
  if (select count(*) from member_privacy_requests where member_id=member and requested_at is not null and withdrawn_at is not null)<>1
    or not exists(select 1 from member_consents where member_id=member and withdrawn_at is not null)
    or exists(select 1 from push_subscriptions where member_id=member and enabled) then
    raise exception 'withdrawal_incomplete'; end if;
  denied:=false;
  begin
    update family_members set status='active' where id=member;
  exception when others then denied:=sqlerrm='protected_identity'; end;
  if not denied then raise exception 'reactivated'; end if;
end;
$test$;
rollback;
