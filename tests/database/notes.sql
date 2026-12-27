-- Run with psql -v ON_ERROR_STOP=1 in an isolated migrated test database only.
begin;
do $test$
declare
  f uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid();
  ids uuid[]:=array[gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid()];
  tokens text[]:='{}'; note uuid; msg uuid; new_id uuid;
  row_id uuid:=gen_random_uuid(); item_id uuid:=gen_random_uuid(); data jsonb; response jsonb;
  first_page jsonb; next_page jsonb;
  folder text:=f::text||'/'||ids[1]::text||'/';
  photo text:=gen_random_uuid()::text||'.jpg'; voice text:=gen_random_uuid()::text||'.webm';
begin
  insert into families(id,name,family_code,admin_password_hash)
    values(f,'Test notes',upper(left(gen_random_uuid()::text,8)),hash_secret('test password')),
          (outsider,'Test others',upper(left(gen_random_uuid()::text,8)),hash_secret('test password'));
  for i in 1..4 loop
    tokens:=tokens||replace(gen_random_uuid()::text,'-','');
    insert into family_members(id,family_id,nickname,role,member_token_hash,access_token_hash,is_admin)
      values(ids[i],case when i=4 then outsider else f end,'Reader '||i,'child',hash_secret(tokens[i]),hash_secret(tokens[i]),i=3);
  end loop;
  insert into storage.objects(id,bucket_id,name) values
    (gen_random_uuid(),'note-media',folder||photo),(gen_random_uuid(),'note-media',folder||voice);
  set local role anon;
  begin perform 1 from family_notes; raise exception 'direct table access'; exception when insufficient_privilege then null; end;
  begin perform claim_note_push(); raise exception 'public push claim'; exception when insufficient_privilege then null; end;
  begin perform resolve_note_media(ids[1],tokens[1],gen_random_uuid(),'anything.jpg');
    raise exception 'browser resolved storage path'; exception when insufficient_privilege then null; end;
  data:=jsonb_build_object('kind','list','title','mixed','color',0,'audience',array[ids[2]],
    'items',jsonb_build_array(jsonb_build_object('id',item_id,'text','last')),
    'blocks',jsonb_build_array(jsonb_build_object('id',row_id,'type','text','text','keep me'),
                              jsonb_build_object('id',item_id,'type','item'),
                              jsonb_build_object('id',gen_random_uuid(),'type','image','file',photo),
                              jsonb_build_object('id',gen_random_uuid(),'type','audio','file',voice,'seconds',60)));
  begin
    perform change_note(ids[1],tokens[1],'save_blocks',jsonb_set(data,'{blocks,3,seconds}','61'));
    raise exception 'accepted recording longer than 60 seconds';
  exception when raise_exception then if sqlerrm<>'invalid_note_audio' then raise; end if; end;
  begin
    perform change_note(ids[2],tokens[2],'save_blocks',data||jsonb_build_object('audience','[]'::jsonb));
    raise exception 'accepted files owned by another member';
  exception when raise_exception then if sqlerrm<>'invalid_note_file' then raise; end if; end;
  note:=(change_note(ids[1],tokens[1],'save_blocks',data)->>'id')::uuid;
  response:=list_note_board(ids[2],tokens[2]);
  if response->'mixed_notes' is distinct from 'true'::jsonb then raise exception 'missing editor capability'; end if;
  if response#>>'{notes,0,body}' is distinct from 'keep me' or response#>>'{notes,0,blocks,1,id}' is distinct from item_id::text
    then raise exception 'ordered content lost'; end if;
  begin
    perform change_note(ids[1],tokens[1],'save',data||jsonb_build_object('id',note,'revision',1));
    raise exception 'legacy save removed mixed note';
  exception when raise_exception then if sqlerrm<>'note_changed' then raise; end if; end;
  begin
    perform change_note(ids[1],tokens[1],'save_blocks',data||jsonb_build_object('blocks',
      (data->'blocks')||jsonb_build_object('type','image','id',gen_random_uuid(),'file','../other.jpg')));
    raise exception 'untrusted media accepted';
  exception when raise_exception then if sqlerrm<>'invalid_note_file' then raise; end if; end;
  reset role;
  set local role service_role;
  if resolve_note_media(ids[2],tokens[2],note,photo) is distinct from folder||photo
     or resolve_note_media(ids[2],tokens[2],note,voice) is distinct from folder||voice
     or resolve_note_media(ids[3],tokens[3],note,photo) is not null
     or resolve_note_media(ids[4],tokens[4],note,voice) is not null
     or resolve_note_media(ids[2],tokens[2],gen_random_uuid(),voice) is not null
    then raise exception 'incorrect attachment access'; end if;
  reset role;
  set local role anon;
  perform change_note(ids[1],tokens[1],'save_blocks',data||jsonb_build_object('id',note,'revision',1,'audience','[]'::jsonb));
  reset role;
  set local role service_role;
  if resolve_note_media(ids[2],tokens[2],note,voice) is not null
     or resolve_note_media(ids[1],tokens[1],note,voice) is distinct from folder||voice
    then raise exception 'attachment access not updated'; end if;
  reset role;
  set local role anon;
  perform change_note(ids[1],tokens[1],'delete',jsonb_build_object('id',note,'revision',2));
  data:=jsonb_build_object('kind','list','title','test checklist','items',jsonb_build_array(
    jsonb_build_object('id',row_id,'text','first','by',ids[2]),jsonb_build_object('id',item_id,'text','last')),
    'color',0,'weekdays',array[1,2,3,4,5,6,7],'audience',array[ids[2]]);
  begin
    perform change_note(ids[1],tokens[1],'save',data||jsonb_build_object('audience',array[ids[4]]));
    raise exception 'cross family audience accepted';
  exception when raise_exception then if sqlerrm <> 'invalid_audience' then raise; end if; end;
  note:=(change_note(ids[1],tokens[1],'save',data)->>'id')::uuid;
  response:=list_note_board(ids[2],tokens[2]);
  if response#>>'{notes,0,id}' is distinct from note::text or response#>>'{notes,0,items,0,by}' is not null
    then raise exception 'visibility or forged completion'; end if;
  for i in 3..4 loop
    if list_note_board(ids[i],tokens[i])->'notes'<>'[]'::jsonb then raise exception 'private read'; end if;
  end loop;
  data:=data||jsonb_build_object('id',note,'revision',1);
  foreach response in array array['"save"'::jsonb,'"share"'::jsonb,'"delete"'::jsonb] loop
    begin
      perform change_note(ids[2],tokens[2],response#>>'{}',data);
      raise exception 'non-owner mutation';
    exception when raise_exception then if sqlerrm <> 'note_denied' then raise; end if; end;
  end loop;
  begin
    perform change_note(ids[1],tokens[1],'share',data||jsonb_build_object('targets',array[ids[3]]));
    raise exception 'forged share target';
  exception when raise_exception then if sqlerrm<>'invalid_audience' then raise; end if; end;
  msg:=(change_note(ids[1],tokens[1],'share',data||jsonb_build_object('targets',array[ids[2]]))->>'message')::uuid;
  if not (list_note_board(ids[2],tokens[2],true)->'shares' ? msg::text)
     or list_note_board(ids[3],tokens[3],true)->'shares'<>'{}'::jsonb then raise exception 'share leak'; end if;
  if exists(select from get_message_for_member(ids[3],tokens[3],msg))
    or not exists(select from get_message_for_member(ids[2],tokens[2],msg) x
                    where x.content='📋' and x.system_event_payload='{"note_share":true}'::jsonb)
    then raise exception 'chat message access or content leak'; end if;
  reset role;
  if (select count(*) from message_recipients where message_id=msg)<>2
     or (select count(*) from message_realtime_events where message_id=msg)<>2 then raise exception 'recipient leak'; end if;
  set local role anon;
  perform change_note(ids[1],tokens[1],'tick',data||jsonb_build_object('item',row_id,'checked',true));
  if list_note_board(ids[2],tokens[2])->'inbox'<>'[]'::jsonb then raise exception 'early alert'; end if;
  begin
    perform change_note(ids[2],tokens[2],'tick',data||jsonb_build_object('item',item_id,'checked',true));
    raise exception 'stale write';
  exception when raise_exception then if sqlerrm <> 'note_changed' then raise; end if; end;
  begin
    perform change_note(ids[2],tokens[2],'tick',data||jsonb_build_object('item',row_id,'checked',false,'revision',2));
    raise exception 'undo others';
  exception when raise_exception then if sqlerrm <> 'note_denied' then raise; end if; end;
  response:=change_note(ids[2],tokens[2],'tick',data||jsonb_build_object('item',item_id,'checked',true,'revision',2));
  if response->>'notify' is distinct from 'true' then raise exception 'completion not queued'; end if;
  if list_note_board(ids[1],tokens[1])->'inbox'->0->>'actor' is distinct from ids[2]::text
     or list_note_board(ids[2],tokens[2])->'inbox'<>'[]'::jsonb then raise exception 'wrong recipient'; end if;
  reset role;
  set local role service_role;
  if (select count(*) from claim_note_push(note,ids[2]) where member_id=ids[1])<>1 then raise exception 'missing push'; end if;
  if exists(select from claim_note_push(note,ids[2])) then raise exception 'duplicate push'; end if;
  reset role;
  set local role anon;
  perform change_note(ids[1],tokens[1],'read',data);
  perform change_note(ids[2],tokens[2],'tick',data||jsonb_build_object('item',item_id,'checked',false,'revision',3));
  if list_note_board(ids[1],tokens[1])->'inbox'<>'[]'::jsonb then raise exception 'stale inbox'; end if;
  perform change_note(ids[2],tokens[2],'tick',data||jsonb_build_object('item',item_id,'checked',true,'revision',4));
  if list_note_board(ids[1],tokens[1])#>>'{inbox,0,read}' is distinct from 'true' then raise exception 'duplicate alert'; end if;
  reset role;
  update family_notes set day=(now() at time zone zone)::date-60 where id=note;
  set local role anon;
  response:=list_note_board(ids[2],tokens[2]);
  if jsonb_array_length(response->'notes')<>2 then raise exception 'rollover failed'; end if;
  select (e->>'id')::uuid into new_id from jsonb_array_elements(response->'notes') e where not (e->>'archived')::boolean
    and not e->'items'->0 ? 'by';
  if new_id is null or new_id=note then raise exception 'carried over checks'; end if;
  response:=list_note_board(ids[2],tokens[2],false,'{"view":"board"}');
  if jsonb_array_length(response->'notes')<>1 or response#>>'{notes,0,id}' is distinct from new_id::text
      or response->>'history_count' is distinct from '1' or response->>'nonce' is null
    then raise exception 'unbounded board'; end if;
  if list_note_board(ids[2],tokens[2],false,jsonb_build_object('view','board','known',response->>'nonce'))
        is distinct from '{"unchanged":true}'::jsonb then raise exception 'lost signal version'; end if;
  response:=list_note_board(ids[2],tokens[2],false,jsonb_build_object('view','item','id',note));
  if jsonb_array_length(response#>'{notes,0,missed_days}') is distinct from 59
     or response#>>'{notes,0,archived}' is distinct from 'true' then raise exception 'missing dates'; end if;
  if list_note_board(ids[2],tokens[2],false,'{"view":"activity"}')#>>'{rows,0,note,id}' is distinct from note::text
     or list_note_board(ids[1],tokens[1],false,'{"view":"activity"}')#>>'{rows,0,actor}' is distinct from ids[2]::text
     or list_note_board(ids[2],tokens[2],true,'{"view":"board"}')->'shares'->msg::text->>'id' is distinct from note::text
    then raise exception 'old activity or share lost'; end if;
  for i in 3..4 loop
    if list_note_board(ids[i],tokens[i],false,jsonb_build_object('view','item','id',note))->'notes'<>'[]'::jsonb
       or list_note_board(ids[i],tokens[i],false,'{"view":"activity"}')->'rows'<>'[]'::jsonb
       or list_note_board(ids[i],tokens[i],false,'{"view":"history"}')->'rows'<>'[]'::jsonb
      then raise exception 'history leak'; end if;
  end loop;

  -- Thirty visible records with a tied completion time exercise both parts of the cursor.
  reset role;
  insert into family_notes(family_id,author_id,kind,title,items,audience,category,color,sticker,zone,day,
                           series_id,archived,completed_at)
  select f,ids[1],'list','old '||s.i,
    jsonb_build_array(jsonb_build_object('id',row_id,'text','milk','by',ids[2],'at',now())),
    array[ids[2]],'shopping',0,'','UTC',current_date-61-s.i,note,true,now()
  from generate_series(1,30) s(i);
  set local role anon;
  first_page:=list_note_board(ids[2],tokens[2],false,'{"view":"history"}');
  next_page:=list_note_board(ids[2],tokens[2],false,jsonb_build_object('view','history','before',first_page->'next'));
  if jsonb_array_length(first_page->'rows')<>30 or jsonb_array_length(next_page->'rows')<>1
      or next_page->>'next' is not null or first_page#>>'{rows,0,missed}' is distinct from '59'
      or next_page#>>'{rows,0,title}' is distinct from 'old 30'
      or (first_page#>'{rows,0}') ? 'items'
    then raise exception 'history cursor or projection'; end if;
  if jsonb_array_length(list_note_board(ids[2],tokens[2],false,
        '{"view":"history","category":"shopping","search":"MILK"}')->'rows')<>30
    then raise exception 'archived item search'; end if;
  first_page:=list_note_board(ids[2],tokens[2],false,'{"view":"activity"}');
  next_page:=list_note_board(ids[2],tokens[2],false,jsonb_build_object('view','activity','before',first_page->'next'));
  if jsonb_array_length(first_page->'rows')<>30 or jsonb_array_length(next_page->'rows')<>1
      or exists(select from jsonb_array_elements(first_page->'rows') e
                where e#>>'{note,id}'=next_page#>>'{rows,0,note,id}')
    then raise exception 'duplicate or missing activity'; end if;

  perform change_note(ids[1],tokens[1],'save',data||jsonb_build_object('id',new_id,'audience','[]'::jsonb));
  if list_note_board(ids[2],tokens[2],false,jsonb_build_object('view','item','id',note))->'notes'<>'[]'::jsonb
      or list_note_board(ids[2],tokens[2],false,'{"view":"activity"}')->'rows'<>'[]'::jsonb
      or list_note_board(ids[2],tokens[2],false,'{"view":"history"}')->'rows'<>'[]'::jsonb
    then raise exception 'paged history after revocation'; end if;
  response:=list_note_board(ids[2],tokens[2]);
  if response->'notes'<>'[]'::jsonb or response->'shares'<>'{}'::jsonb then raise exception 'history still visible'; end if;
  if exists(select from get_message_for_member(ids[2],tokens[2],msg)) then raise exception 'stale chat access'; end if;
  begin
    perform change_note(ids[1],tokens[1],'share',jsonb_build_object('id',new_id,'revision',2,'targets','[]'::jsonb));
    raise exception 'private share';
  exception when raise_exception then if sqlerrm<>'invalid_audience' then raise; end if; end;
  perform change_note(ids[1],tokens[1],'delete',jsonb_build_object('id',new_id,'revision',2));
  if list_note_board(ids[1],tokens[1])->'notes'<>'[]'::jsonb then raise exception 'residual series'; end if;
  data:=data-'id'-'revision';
  perform change_note(ids[1],tokens[1],'save',data||jsonb_build_object('kind','template','weekdays','[]'::jsonb,'audience','all'));
  if list_note_board(ids[2],tokens[2])->'notes'<>'[]'::jsonb then raise exception 'template leak'; end if;
  note:=(change_note(ids[1],tokens[1],'save',data||jsonb_build_object('audience','all','notify',false))->>'id')::uuid;
  data:=data||jsonb_build_object('id',note,'checked',true,'item',row_id,'revision',1);
  perform change_note(ids[3],tokens[3],'tick',data);
  response:=change_note(ids[2],tokens[2],'tick',data||jsonb_build_object('item',item_id,'revision',2));
  if response->>'notify' is distinct from 'false' then raise exception 'opt-out posted'; end if;
  if list_note_board(ids[1],tokens[1])->'inbox'<>'[]'::jsonb then raise exception 'opt-out ignored'; end if;
  perform change_note(ids[2],tokens[2],'tick',data||jsonb_build_object('item',item_id,'revision',3,'checked',false));
  perform change_note(ids[1],tokens[1],'save',data||jsonb_build_object('audience','all','revision',4));
  perform change_note(ids[2],tokens[2],'tick',data||jsonb_build_object('item',item_id,'revision',5));
  if jsonb_array_length(list_note_board(ids[3],tokens[3])->'inbox')<>1
    or jsonb_array_length(list_note_board(ids[1],tokens[1])->'inbox')<>1
    or list_note_board(ids[2],tokens[2])->'inbox'<>'[]'::jsonb
    or list_note_board(ids[4],tokens[4])->'inbox'<>'[]'::jsonb then raise exception 'family fanout'; end if;
  reset role;
  update family_members set status='removed' where id=ids[1];
  set local role anon;
  begin perform list_note_board(ids[1],tokens[1],false,'{"view":"board","known":"stale"}');
    raise exception 'removed identity in paged request';
  exception when raise_exception then if sqlerrm <> 'unauthorized' then raise; end if; end;
  begin perform list_note_board(ids[1],tokens[1]); raise exception 'removed identity';
  exception when raise_exception then if sqlerrm <> 'unauthorized' then raise; end if; end;
  reset role;
end $test$;
select 'notes access, scoped chat, revisions, completion, lease, rollover, revocation passed';
rollback;
