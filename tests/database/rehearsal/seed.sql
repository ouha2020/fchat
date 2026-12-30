-- For the empty offline rehearsal cluster only. No external identities, devices or addresses.
begin;
do $fixture$
declare
  f uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); owner_id uuid:=gen_random_uuid();
  ids uuid[]:='{}'; k text[]:='{}'; i integer; u uuid; item uuid:=gen_random_uuid();
  photo uuid; meeting uuid; note_id uuid;
  folder text; picture text:=gen_random_uuid()::text||'.png'; recording text:=gen_random_uuid()::text||'.webm';
  room text:='family/'||f||'/'; avatar text;
begin
  if inet_server_addr() is not null or current_setting('cron.launch_active_jobs',true) is distinct from 'off'
    or exists(select from families) or exists(select from storage.objects) or exists(select from cron.job)
    then raise exception 'requires empty offline fixture'; end if;
  insert into auth.users(id) values(owner_id);
  insert into families(id,name,family_code,admin_password_hash,owner_user_id)
    values(f,'R1-A',upper(left(gen_random_uuid()::text,8)),hash_secret(gen_random_uuid()::text),owner_id),
          (other,'R1-B',upper(left(gen_random_uuid()::text,8)),hash_secret(gen_random_uuid()::text),null);
  for i in 1..5 loop
    u:=gen_random_uuid(); ids:=array_append(ids,u); k:=array_append(k,reverse(u::text));
    insert into family_members(id,family_id,nickname,role,member_token_hash,access_token_hash,is_admin,user_id)
      values(u,case when i=5 then other else f end,'QA-'||i,'child',hash_secret(k[i]),hash_secret(k[i]),i in (4,5),case when i=4 then owner_id end);
  end loop;
  -- Reproducible fake handles are only for this network-isolated fixture.
  insert into member_consents(member_id,age_band,policy_version,guardian_id,guardian_approved_at)
    values(ids[1],'adult','family-safety-v1',null,null),(ids[2],'teen','family-safety-v1',ids[4],now());
  folder:=f||'/'||ids[1]||'/';
  avatar:='avatars/'||f||'/'||ids[1]||'/profile.png';
  insert into storage.objects(bucket_id,name) values
    ('chat-images',room||'private.png'),('chat-images',room||'group.png'),('chat-images',avatar),
    ('chat-audios',room||'comment.webm'),('chat-audios',room||'voice.webm'),
    ('note-media',folder||picture),('note-media',folder||recording);
  set local role anon;
  if (member_privacy(ids[1],k[1],'status')->>'confirmMedia') is distinct from 'false'
    or (member_privacy(ids[2],k[2],'status')->>'confirmMedia') is distinct from 'true'
    then raise exception 'invalid role/age decision'; end if;
  perform send_message(ids[1],k[1],'image',p_image_url=>'storage://chat-images/'||room||'private.png',p_recipient_member_id=>ids[2]);
  perform send_message(ids[1],k[1],'text','Fixture only');
  photo:=send_message(ids[1],k[1],'image',p_image_url=>'storage://chat-images/'||room||'group.png');
  perform send_message(ids[1],k[1],'audio',p_audio_url=>'storage://chat-audios/'||room||'voice.webm',p_audio_duration_ms=>1000);
  perform send_message(ids[1],k[1],'location',p_latitude=>0,p_longitude=>0);
  perform update_member_avatar(ids[1],k[1],'storage://chat-images/'||avatar);
  perform add_album_item(ids[1],k[1],'storage://chat-images/'||room||'group.png',photo);
  meeting:=create_schedule_item(p_member_id=>ids[1],p_member_token=>k[1],p_title=>'Fixture',p_note=>null,
    p_item_type=>'schedule',p_visibility=>'private',p_starts_at=>now()+interval '1 day',p_ends_at=>now()+interval '1 day 1 hour',
    p_remind_at=>null,p_assignee_member_id=>ids[2],p_recurrence_rule=>'none');
  perform create_schedule_context_event(p_member_id=>ids[1],p_member_token=>k[1],p_schedule_item_id=>meeting,p_event_type=>'audio',
    p_visibility=>'private',p_recipient_member_id=>ids[2],p_audio_url=>'storage://chat-audios/'||room||'comment.webm',p_audio_duration_ms=>1000);
  note_id:=(change_note(ids[1],k[1],'save_blocks',jsonb_build_object('kind','list','title','Fixture','color',0,
    'audience',array[ids[2]],'items',jsonb_build_array(jsonb_build_object('id',item,'text','item')),
    'blocks',jsonb_build_array(jsonb_build_object('id',item,'type','item'),
      jsonb_build_object('id',gen_random_uuid(),'type','image','file',picture),
      jsonb_build_object('id',gen_random_uuid(),'type','audio','file',recording,'seconds',1))))->>'id')::uuid;
  perform member_privacy(ids[2],k[2],'request_deletion');
  perform member_privacy(ids[3],k[3],'withdraw');
  if exists(select from validate_member(ids[3],k[3],null)) then raise exception 'withdrawn access';end if;
  reset role;
end $fixture$;
commit;
