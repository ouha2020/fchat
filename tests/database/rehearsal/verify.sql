-- Both before dump and after restore. The handling exercise always rolls back.
begin;
do $verify$
declare
  ids uuid[]; i int; k text; photo uuid; meeting uuid; activity uuid; note_id uuid; allowed boolean;
  ref text; file text; result text; reviewed int;
begin
  if inet_server_addr() is not null or current_setting('cron.launch_active_jobs',true) is distinct from 'off'
    or exists(select from cron.job) or (select count(*) from families)<>2
    or (select count(*) from family_members)<>5 or (select count(*) from storage.objects)<>7
    or (select count(*) from messages)<>5 or (select count(*) from album_items)<>1
    or (select count(*) from family_notes)<>1 then raise exception 'incomplete isolated dataset';end if;
  select array_agg(id order by nickname) into ids from family_members;
  if not (select relrowsecurity from pg_class where oid='public.family_members'::regclass)
    or exists (select from pg_policies where schemaname='public' and tablename='family_members'
               and policyname='members are readable by anon')
    or has_table_privilege('anon','public.family_members','SELECT,INSERT,UPDATE,DELETE')
    or has_table_privilege('authenticated','public.family_members','SELECT,INSERT,UPDATE,DELETE')
    then raise exception 'member table must require authorized access'; end if;
  select id into strict photo from messages where image_url like '%/private.png';
  select id,schedule_item_id into strict activity,meeting from family_context_events where audio_url like '%/comment.webm';
  select id into strict note_id from family_notes;
  if (select count(*) from message_recipients where message_id=photo)<>2
    or (select count(*) from family_context_event_recipients where event_id=activity)<>2
    or not exists(select from member_consents where member_id=ids[2] and guardian_id=ids[4] and age_band='teen')
    or not exists(select from member_privacy_requests where member_id=ids[2] and resolved_at is null and requested_at is not null)
    or not exists(select from member_privacy_requests where member_id=ids[3] and withdrawn_at is not null and requested_at is null)
    or not exists(select from families where owner_user_id=(select user_id from family_members where id=ids[4]))
    then raise exception 'recipient, owner or consent mismatch';end if;
  if exists(
    with refs(url) as (
      select image_url from messages union select audio_url from messages union
      select audio_url from family_context_events union select avatar_url from family_members union
      select image_ref from album_items union select 'storage://note-media/'||n.family_id||'/'||n.author_id||'/'||(b->>'file')
        from family_notes n, lateral jsonb_array_elements(n.blocks) b where b ? 'file'
    ), objects as (select 'storage://'||bucket_id||'/'||name as url from storage.objects)
    select 1 from refs full join objects using(url) where (refs.url is null) <> (objects.url is null)
  ) then raise exception 'missing or orphan object';end if;
  for i in 1..5 loop
    k:=reverse(ids[i]::text); allowed:=i in (1,2);
    set local role anon;
    if exists(select from validate_member(ids[i],k,null)) <> (i<>3) then raise exception 'session state';end if;
    if i<>3 then
      if exists(select from get_message_for_member(ids[i],k,photo))<>allowed
        or exists(select from get_schedule_item_for_member(ids[i],k,meeting))<>allowed then raise exception 'private visibility';end if;
      if allowed and not exists(select from list_schedule_context_events_for_member(ids[i],k,meeting) where id=activity)
        then raise exception 'private recording missing';end if;
    else
      begin
        perform send_message(ids[i],k,'text','Must not send');
        raise exception 'removed sender permitted';
      exception when others then if sqlerrm<>'unauthorized' then raise;end if;end;
    end if;
    begin
      select image_ref into strict ref from list_album_items(ids[i],k,ids[1]);
      if i in (3,5) or ref not like '%/group.png' then raise exception 'album isolation';end if;
    exception when others then
      if not ((i=3 and sqlerrm='unauthorized') or (i=5 and sqlerrm='forbidden')) then raise;end if;
    end;
    reset role;
    for ref in select name from storage.objects where bucket_id='note-media' loop
      file:=split_part(ref,'/',3);
      set local role service_role;
      result:=resolve_note_media(ids[i],k,note_id,file);
      reset role;
      if result is distinct from (case when allowed then ref end) then raise exception 'attachment access';end if;
    end loop;
  end loop;
  -- Operator tabletop. Check a different claimant is denied. Test a scoped exit and
  -- review the shared-content boundary without treating it as a completed erasure.
  set local role anon;
  begin
    perform member_privacy(ids[2],reverse(ids[1]::text),'status');
    raise exception 'identity mismatch permitted';
  exception when others then if sqlerrm<>'unauthorized' then raise;end if;end;
  if member_privacy(ids[2],reverse(ids[2]::text),'status')->>'pending' is distinct from 'true'
    then raise exception 'request lost';end if;
  perform member_privacy(ids[2],reverse(ids[2]::text),'withdraw');
  if exists(select from validate_member(ids[2],reverse(ids[2]::text),null)) then raise exception 'access remains'; end if;
  reset role;
  if not exists(select from member_privacy_requests where member_id=ids[2] and withdrawn_at is not null and resolved_at is null)
    or not exists(select from messages where id=photo) then raise exception 'request or shared content lost';end if;
  -- Only a simulated reviewed response, not deletion. Roll back both changes.
  set local role service_role;
  update member_privacy_requests set resolved_at=now() where member_id=ids[2] and requested_at is not null and resolved_at is null;
  get diagnostics reviewed=row_count;
  reset role;
  if reviewed<>1 or exists(select from member_privacy_requests where member_id<>ids[2] and resolved_at is not null) then
    raise exception 'case closure scope';end if;
end $verify$;
rollback;
