-- Ordered content is independent of check state. A block references an existing
-- checklist item by id. Only the existing tick action can set the actor and time.
alter table family_notes add column if not exists blocks jsonb not null default '[]'::jsonb;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('note-media','note-media',false,2097152,
  array['image/jpeg','image/png','image/webp','audio/webm','audio/mp4','audio/ogg'])
on conflict(id) do nothing;
do $$
begin
  if not exists(select from storage.buckets where id='note-media' and public=false) then
    raise exception 'private_note_media_required';
  end if;
end $$;

-- Keep the bucket inaccessible even if a separate bucket has a broad client policy.
drop policy if exists note_media_service_only on storage.objects;
create policy note_media_service_only on storage.objects as restrictive
  for all to anon, authenticated using(bucket_id <> 'note-media') with check(bucket_id <> 'note-media');

create or replace function normalize_note_blocks(p_blocks jsonb,p_items jsonb,p_family uuid,p_author uuid)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  b jsonb;
  result jsonb := '[]';
  block_id uuid;
  seen uuid[] := '{}';
  checklist_index int := 0;
  media_count int := 0;
  filename text;
  style text;
  duration int;
begin
  if jsonb_typeof(p_blocks) is distinct from 'array' or jsonb_array_length(p_blocks)>180 then
    raise exception 'invalid_blocks';
  end if;
  for b in select value from jsonb_array_elements(p_blocks) loop
    block_id := (b->>'id')::uuid;
    if block_id is null or block_id=any(seen) then raise exception 'invalid_block_id'; end if;
    seen := array_append(seen,block_id);
    if b->>'type'='item' then
      if p_items->checklist_index->>'id' is distinct from block_id::text then raise exception 'invalid_item'; end if;
      checklist_index := checklist_index+1;
      result := result || jsonb_build_object('type','item','id',block_id);
    elsif b->>'type'='text' then
      style := coalesce(b->>'style','plain');
      if style not in ('plain','heading','bold') or jsonb_typeof(b->'text') is distinct from 'string'
         or length(trim(b->>'text')) not between 1 and 5000 then raise exception 'invalid_paragraph'; end if;
      result := result || jsonb_build_object('type','text','id',block_id,'text',b->>'text','style',style);
    elsif b->>'type' in ('image','audio') then
      media_count := media_count + 1;
      filename := b->>'file';
      if media_count>20 or filename is null or filename !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|png|webp|webm|m4a|ogg)$'
        or ((b->>'type'='image') <> (filename ~ '[.](jpg|png|webp)$'))
        or not exists(select from storage.objects o where o.bucket_id='note-media'
              and o.name=p_family::text||'/'||p_author::text||'/'||filename) then
        raise exception 'invalid_note_file';
      end if;
      duration := case when b->>'type'='audio' then (b->>'seconds')::int end;
      if b->>'type'='audio' and (duration is null or duration not between 1 and 60) then
        raise exception 'invalid_note_audio';
      end if;
      result := result || jsonb_strip_nulls(jsonb_build_object('type',b->>'type','id',block_id,
                 'file',filename,'seconds',duration));
    else
      raise exception 'invalid_block';
    end if;
  end loop;
  if checklist_index<>jsonb_array_length(p_items) then raise exception 'invalid_items'; end if;
  return result;
end $$;
revoke all on function normalize_note_blocks(jsonb,jsonb,uuid,uuid) from public,anon,authenticated;

-- The media endpoint passes credentials, not a client-provided path. Every
-- read must match the exact occurrence and a file still referenced by it.
create or replace function resolve_note_media(p_member_id uuid,p_member_token text,p_note_id uuid,p_file text)
returns text language sql security definer set search_path = public, extensions as $$
  select n.family_id::text||'/'||n.author_id::text||'/'||p_file
  from current_member_from_token(p_member_id,p_member_token) m
  join family_notes n on n.family_id=m.family_id and n.id=p_note_id
  join family_members a on a.id=n.author_id and a.family_id=n.family_id and a.status='active'
  where (m.id=n.author_id or n.audience is null or m.id=any(n.audience))
    and exists(select from jsonb_array_elements(n.blocks) b
               where b->>'type' in ('image','audio') and b->>'file'=p_file);
$$;
revoke all on function resolve_note_media(uuid,text,uuid,text) from public,anon,authenticated;
grant execute on function resolve_note_media(uuid,text,uuid,text) to service_role;

create or replace function roll_note_series(p_family uuid,p_reader uuid)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare
  n family_notes%rowtype;
  today date;
  due date;
  fresh jsonb;
begin
  for n in select * from family_notes f where f.family_id=p_family and not f.archived
    and exists(select from family_members fm where fm.id=f.author_id and fm.status='active' and fm.family_id=f.family_id)
    and cardinality(f.weekdays)>0 and f.day < (now() at time zone f.zone)::date
    and (p_reader=f.author_id or f.audience is null or p_reader=any(f.audience))
    order by f.id for update loop
    today := (now() at time zone n.zone)::date;
    due := n.day + 1;
    while due <= today loop
      if extract(isodow from due)::int=any(n.weekdays) then
        if fresh is null then
          select jsonb_agg(jsonb_build_object('id',e->>'id','text',e->>'text') order by i)
          into fresh from jsonb_array_elements(n.items) with ordinality as x(e,i);
        end if;
        update family_notes set archived=true,revision=revision+1 where id=n.id;
        insert into family_notes(family_id,author_id,kind,title,body,blocks,items,audience,category,color,sticker,
          pinned,notify,weekdays,zone,day,series_id)
        values(n.family_id,n.author_id,'list',n.title,n.body,n.blocks,fresh,n.audience,n.category,n.color,n.sticker,
          n.pinned,n.notify,n.weekdays,n.zone,due,n.series_id) returning id into n.id;
      end if;
      due := due + 1;
    end loop;
    if fresh is not null then
      perform signal_note_readers(p_family,case when n.audience is not null then n.audience||n.author_id end);
      fresh := null;
    end if;
  end loop;
end $$;
revoke all on function roll_note_series(uuid,uuid) from public,anon,authenticated;

create or replace function list_note_board(p_member_id uuid,p_member_token text,p_chat boolean default false)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
#variable_conflict use_column
declare
  m record;
  channel_id uuid;
begin
  select * into m from current_member_from_token(p_member_id,p_member_token);
  if not found then raise exception 'unauthorized'; end if;
  select topic into channel_id from note_topics where member_id=m.id;
  if not found then
    insert into note_topics(member_id) values(m.id) on conflict do nothing;
    select topic into channel_id from note_topics where member_id=m.id;
    insert into note_signals(topic) values(channel_id) on conflict do nothing;
  end if;
  if not p_chat then perform roll_note_series(m.family_id,m.id); end if;
  return (
    with visible as (
      select n.* from family_notes n
      where n.family_id=m.family_id and (m.id=n.author_id or n.audience is null or m.id=any(n.audience))
        and exists(select from family_members a where a.id=n.author_id and a.status='active' and a.family_id=m.family_id)
        and (not p_chat or exists(select from note_completions c where c.note_id=n.id and c.member_id=m.id and c.active)
             or exists(select from note_shares s join message_recipients r on r.message_id=s.message_id
                       where s.note_id=n.id and r.member_id=m.id))
    )
    select jsonb_build_object(
      'topic',channel_id,'mixed_notes',true,
      'notes',case when p_chat then '[]'::jsonb else coalesce((
        select jsonb_agg(to_jsonb(n)-'family_id' order by n.pinned desc,n.updated_at desc) from visible n
      ),'[]') end,
      'inbox',coalesce((select jsonb_agg(jsonb_build_object(
          'id',n.id,'title',n.title,'actor',c.actor_id,'at',c.completed_at,'read',c.read_at is not null,
          'total',jsonb_array_length(n.items)) order by c.completed_at desc)
        from note_completions c join visible n on n.id=c.note_id
        where c.member_id=m.id and c.active and n.completed_at is not null and n.notify),'[]'),
      'shares',coalesce((select jsonb_object_agg(s.message_id,jsonb_build_object(
          'id',n.id,'title',n.title,'total',jsonb_array_length(n.items),
          'done',(select count(*) from jsonb_array_elements(n.items) e where e ? 'by')))
        from note_shares s join visible n on n.id=s.note_id
        join message_recipients r on r.message_id=s.message_id and r.member_id=m.id
        join messages msg on msg.id=s.message_id and msg.deleted_at is null),'{}')
    )
  );
end $$;
revoke all on function list_note_board(uuid,text,boolean) from public;
grant execute on function list_note_board(uuid,text,boolean) to anon,authenticated;

create or replace function change_note(p_member_id uuid,p_member_token text,p_action text,p_data jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
#variable_conflict use_column
declare
  m record;
  n family_notes%rowtype;
  original family_notes%rowtype;
  readers uuid[];
  targets uuid[];
  previously uuid[];
  row_data jsonb;
  old_item jsonb;
  row_id uuid;
  items_out jsonb := '[]';
  msg uuid;
  tick boolean;
  complete boolean := false;
  notify_pending boolean := false;
  zone_name text;
  mixed boolean := p_action='save_blocks';
begin
  select * into m from current_member_from_token(p_member_id,p_member_token);
  if not found then raise exception 'unauthorized'; end if;
  -- A distinct action makes older installations fail closed instead of dropping content.
  if mixed then p_action := 'save'; end if;
  if p_action='read' then
    update note_completions c set read_at=now()
     where c.member_id=m.id and c.active and c.read_at is null
       and (p_data->>'id' is null or c.note_id=(p_data->>'id')::uuid)
       and exists (select from family_notes f where f.id=c.note_id and f.family_id=m.family_id
                    and (m.id=f.author_id or f.audience is null or m.id=any(f.audience)));
    if found then perform signal_note_readers(m.family_id,array[m.id]); end if;
    return '{}'::jsonb;
  end if;
  if p_action='save' and p_data->>'id' is null then
    n.id := gen_random_uuid();
    n.family_id := m.family_id;
    n.author_id := m.id;
    n.revision := 0;
    n.series_id := n.id;
    zone_name := coalesce(nullif(p_data->>'zone',''),'UTC');
    if not exists(select from pg_timezone_names where name=zone_name) then raise exception 'invalid_zone'; end if;
    n.zone := zone_name;
    n.day := (now() at time zone n.zone)::date;
  else
    select * into n from family_notes f where f.id=(p_data->>'id')::uuid and f.family_id=m.family_id
      and not f.archived and (m.id=f.author_id or f.audience is null or m.id=any(f.audience))
      and exists(select from family_members a where a.id=f.author_id and a.status='active' and a.family_id=m.family_id)
      for update;
    if not found or (p_action is distinct from 'tick' and m.id<>n.author_id) then raise exception 'note_denied'; end if;
    if (p_data->>'revision')::int is distinct from n.revision or exists(
      select from generate_series(1,least(7,(now() at time zone n.zone)::date-n.day)) i
      where extract(isodow from n.day+i)::int=any(n.weekdays)
    ) then raise exception 'note_changed'; end if;
    original := n;
    previously := case when n.audience is not null then n.audience||n.author_id end;
  end if;

  if p_action='save' then
    if not mixed and coalesce(original.blocks,'[]') <> '[]' then raise exception 'note_changed'; end if;
    n.kind := p_data->>'kind';
    n.title := trim(coalesce(p_data->>'title',''));
    n.body := case when n.kind='text' then trim(coalesce(p_data->>'body','')) else '' end;
    n.category := trim(coalesce(p_data->>'category',''));
    n.color := (p_data->>'color')::smallint;
    n.sticker := coalesce(p_data->>'sticker','');
    n.pinned := coalesce((p_data->>'pinned')::boolean,false);
    n.notify := n.kind='list' and coalesce((p_data->>'notify')::boolean,true);
    if (n.revision>0 and n.kind<>original.kind and (not mixed or 'template' in (n.kind,original.kind)))
       or (mixed and n.kind='template') or (not mixed and n.kind='text' and n.title='' and n.body='')
       or (n.kind='template' and n.title='') then raise exception 'invalid_note'; end if;
    -- Missing scope is private. Never promote invalid recipients to family.
    if n.kind='template' then
      n.audience := '{}';
    elsif p_data->>'audience'='all' then
      n.audience := null;
    else
      n.audience := array(select distinct x::uuid from jsonb_array_elements_text(p_data->'audience') x);
      if exists(select from unnest(n.audience) x where x is null or not exists(
        select from family_members a where a.id=x and a.family_id=m.family_id and a.status='active' and a.id<>m.id
      )) then raise exception 'invalid_audience'; end if;
    end if;
    n.weekdays := array(select distinct x::int from jsonb_array_elements_text(p_data->'weekdays') x order by 1);
    if exists(select from unnest(n.weekdays) x where x is null or x not between 1 and 7)
      or (n.kind<>'list' and cardinality(n.weekdays)>0) then raise exception 'invalid_repeat'; end if;
    if cardinality(n.weekdays)>0 and n.weekdays is distinct from original.weekdays then
      n.day := (now() at time zone n.zone)::date;
    end if;
    if n.kind<>'text' then
      if jsonb_array_length(p_data->'items') not between 1 and 80 or p_data->'items' is null then raise exception 'invalid_items'; end if;
      for row_data in select * from jsonb_array_elements(p_data->'items') loop
        row_id := coalesce((row_data->>'id')::uuid,gen_random_uuid());
        if length(trim(coalesce(row_data->>'text',''))) not between 1 and 240
            or items_out @> jsonb_build_array(jsonb_build_object('id',row_id)) then raise exception 'invalid_item'; end if;
        select e into old_item from jsonb_array_elements(original.items) e
          where e->>'id'=row_id::text and e->>'text'=trim(row_data->>'text');
        -- An edited task starts unchecked. Client-supplied actors and timestamps are ignored.
        items_out := items_out || coalesce(old_item,jsonb_build_object('id',row_id,'text',trim(row_data->>'text')));
      end loop;
    end if;
    n.items := items_out;
    n.blocks := '[]';
    if mixed then
      n.blocks := normalize_note_blocks(p_data->'blocks',items_out,n.family_id,n.author_id);
      select coalesce(string_agg(b->>'text',chr(10) order by idx),'') into n.body
        from jsonb_array_elements(n.blocks) with ordinality x(b,idx) where b->>'type'='text';
      if n.kind='text' and n.title='' and n.blocks='[]' then raise exception 'invalid_note'; end if;
    end if;
    if n.revision=0 then
      insert into family_notes(id,family_id,author_id,kind,title,body,blocks,items,audience,category,color,sticker,
        pinned,notify,weekdays,zone,day,series_id)
      values(n.id,m.family_id,m.id,n.kind,n.title,n.body,n.blocks,n.items,n.audience,n.category,n.color,n.sticker,
        n.pinned,n.notify,n.weekdays,n.zone,n.day,n.series_id);
    else
      -- A new grant never retroactively gives access to older occurrences.
      if n.audience is not null and n.audience is distinct from original.audience then
        update family_notes f set audience=array(
          select x from unnest(n.audience) x where f.audience is null or x=any(f.audience))
          where f.series_id=n.series_id and f.archived;
      end if;
      update family_notes set kind=n.kind,title=n.title,body=n.body,blocks=n.blocks,items=n.items,audience=n.audience,category=n.category,
        color=n.color,sticker=n.sticker,pinned=n.pinned,notify=n.notify,weekdays=n.weekdays,day=n.day,
        revision=revision+1,updated_at=now(),
        completed_at=case when n.kind='list' and not exists(select from jsonb_array_elements(n.items) e where not e ? 'by')
                        then completed_at end
      where id=n.id;
      update note_completions c set active=false from family_notes f
        where f.series_id=n.series_id and c.note_id=f.id and
        (not f.notify or f.completed_at is null or (f.audience is not null and
         c.member_id<>f.author_id and not c.member_id=any(f.audience)));
    end if;
  elsif p_action='tick' then
    if n.kind<>'list' then raise exception 'note_denied'; end if;
    tick := (p_data->>'checked')::boolean;
    select e into row_data from jsonb_array_elements(n.items) e where e->>'id'=p_data->>'item';
    if not found or tick is null or (row_data ? 'by' and row_data->>'by'<>m.id::text) then
      raise exception 'note_denied';
    end if;
    if tick=(row_data ? 'by') then return jsonb_build_object('id',n.id); end if;
    select jsonb_agg(case when e->>'id'<>p_data->>'item' then e
        when tick then e||jsonb_build_object('by',m.id,'at',now()) else e-'by'-'at' end order by i)
      into n.items from jsonb_array_elements(n.items) with ordinality t(e,i);
    complete := tick and not exists(select from jsonb_array_elements(n.items) e where not e ? 'by');
    update family_notes set items=n.items,updated_at=now(),revision=revision+1,
      completed_at=case when complete then now() end where id=n.id;
    update note_completions set active=false where note_id=n.id and active;
    if complete and n.notify then
      insert into note_completions(note_id,member_id,actor_id)
      select n.id,f.id,m.id from family_members f where f.family_id=m.family_id and f.status='active'
        and f.id<>m.id and (f.id=n.author_id or n.audience is null or f.id=any(n.audience))
      on conflict (note_id,member_id) do update set active=true,actor_id=m.id,completed_at=now();
      select exists(select from note_completions c where c.note_id=n.id and c.active and c.read_at is null
        and c.pushed_at is null and c.claimed_at is null) into notify_pending;
    end if;
  elsif p_action='share' then
    targets := array(select f.id from family_members f where f.family_id=m.family_id and f.status='active'
        and f.id<>m.id and (n.audience is null or f.id=any(n.audience)) order by f.id);
    if cardinality(targets)=0 or targets is distinct from
      array(select x::uuid from jsonb_array_elements_text(p_data->'targets') x order by 1)
      then raise exception 'invalid_audience'; end if;
    msg := gen_random_uuid();
    insert into note_shares(message_id,note_id) values(msg,n.id);
    insert into messages(id,family_id,sender_member_id,message_type,content,system_event_payload,push_requested_at)
      values(msg,m.family_id,m.id,'system','📋',jsonb_build_object('note_share',true),now());
    if targets is distinct from array(select r.member_id from message_recipients r
        where r.message_id=msg and r.member_id<>m.id order by 1) then raise exception 'invalid_audience'; end if;
  elsif p_action='delete' then
    delete from message_recipients r using note_shares s, family_notes f
      where f.series_id=n.series_id and f.id=s.note_id and s.message_id=r.message_id;
    delete from family_notes where series_id=n.series_id;
  else raise exception 'invalid_action';
  end if;

  if p_action='save' and n.revision>0 and n.audience is distinct from original.audience then
    delete from message_recipients r using note_shares s, family_notes f
      where f.series_id=n.series_id and f.id=s.note_id and s.message_id=r.message_id
        and f.audience is not null and r.member_id<>f.author_id and not r.member_id=any(f.audience);
  end if;
  readers := case when n.audience is not null and (n.revision=0 or previously is not null)
                  then coalesce(previously,'{}')||n.audience||n.author_id end;
  perform signal_note_readers(m.family_id,readers);
  return jsonb_build_object('id',n.id,'completed',complete,'notify',notify_pending,'message',msg);
end $$;
revoke all on function change_note(uuid,text,text,jsonb) from public;
grant execute on function change_note(uuid,text,text,jsonb) to anon,authenticated;

insert into app_schema_migrations(version,name,description)
values ('20261227_mixed_notes','mixed_notes','Ordered paragraphs and checklist items with private note media')
on conflict (version) do nothing;
notify pgrst, 'reload schema';
