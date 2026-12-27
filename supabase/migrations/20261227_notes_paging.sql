-- M15. Keep the three-argument RPC for installed clients. No backfill or deletion of history.
alter table family_notes add column if not exists missed_days date[] not null default '{}';
create index if not exists family_notes_history_idx on family_notes(family_id,day desc,id desc) where archived;
create index if not exists family_notes_activity_idx on family_notes(family_id,completed_at desc,id desc)
  where completed_at is not null;

-- Each series keeps its last real occurrence and the dates between that and the new one.
-- Do not copy entire checklists and private attachment references for unused days.
create or replace function roll_note_series(p_family uuid,p_reader uuid)
returns void language plpgsql security definer set search_path = public, extensions as $$
#variable_conflict use_column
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
    select max(today-s.i) into due from generate_series(0,6) s(i)
      where today-s.i>n.day and extract(isodow from today-s.i)::int=any(n.weekdays);
    if due is null then continue; end if;
    select jsonb_agg(jsonb_build_object('id',e->>'id','text',e->>'text') order by i)
      into fresh from jsonb_array_elements(n.items) with ordinality as x(e,i);
    update family_notes set archived=true, revision=revision+1,
      missed_days=array(select n.day+s.i from generate_series(1,due-n.day-1) s(i)
        where extract(isodow from n.day+s.i)::int=any(n.weekdays) order by s.i)
      where id=n.id;
    insert into family_notes(family_id,author_id,kind,title,body,blocks,items,audience,category,color,sticker,
      pinned,notify,weekdays,zone,day,series_id)
    values(n.family_id,n.author_id,'list',n.title,n.body,n.blocks,fresh,n.audience,n.category,n.color,n.sticker,
      n.pinned,n.notify,n.weekdays,n.zone,due,n.series_id);
    perform signal_note_readers(p_family,case when n.audience is not null then n.audience||n.author_id end);
  end loop;
end $$;
revoke all on function roll_note_series(uuid,uuid) from public,anon,authenticated;

-- All four projections apply the same current grants, including for a deep link into history.
-- p_page has no default, so older three-argument requests are unambiguous in PostgREST.
create or replace function list_note_board(p_member_id uuid,p_member_token text,p_chat boolean,p_page jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
#variable_conflict use_column
declare
  m record;
  channel_id uuid;
  stamp uuid;
  mode_name text := p_page->>'view';
  target uuid;
  cursor_id uuid;
  cursor_day date;
  cursor_time timestamptz;
  term text := lower(trim(coalesce(p_page->>'search','')));
  result jsonb;
  next_page jsonb;
begin
  select * into m from current_member_from_token(p_member_id,p_member_token);
  if not found then raise exception 'unauthorized'; end if;
  if mode_name is null or mode_name not in ('board','item','history','activity')
     or p_chat is null or (p_chat and mode_name<>'board') then raise exception 'invalid_page'; end if;

  if mode_name='board' then
    select topic into channel_id from note_topics where member_id=m.id;
    if not found then
      insert into note_topics(member_id) values(m.id) on conflict do nothing;
      select topic into channel_id from note_topics where member_id=m.id;
      insert into note_signals(topic) values(channel_id) on conflict do nothing;
    end if;
    if not p_chat then perform roll_note_series(m.family_id,m.id); end if;
    select nonce into stamp from note_signals where topic=channel_id;
    if stamp::text=p_page->>'known' then return jsonb_build_object('unchanged',true); end if;
  elsif mode_name='item' then
    target := (p_page->>'id')::uuid;
    if target is null then raise exception 'invalid_page'; end if;
  elsif p_page->'before' is not null then
    cursor_id := (p_page#>>'{before,id}')::uuid;
    if cursor_id is null or p_page#>>'{before,date}' is null then raise exception 'invalid_page'; end if;
    if mode_name='history' then cursor_day := (p_page#>>'{before,date}')::date;
    else cursor_time := (p_page#>>'{before,date}')::timestamptz; end if;
  end if;

  with visible as not materialized (
    select f.* from family_notes f where f.family_id=m.family_id
      and (m.id=f.author_id or f.audience is null or m.id=any(f.audience))
      and exists(select from family_members a where a.id=f.author_id and a.status='active' and a.family_id=m.family_id)
  ), unread as not materialized (
    select n.id,n.title,n.archived,c.actor_id,c.completed_at,jsonb_array_length(n.items) as total
      from note_completions c join visible n on n.id=c.note_id
      where c.member_id=m.id and c.active and c.read_at is null and n.completed_at is not null and n.notify
  )
  select case mode_name
    when 'board' then jsonb_build_object(
      'topic',channel_id,'nonce',stamp,'mixed_notes',true,
      'notes',case when p_chat then '[]'::jsonb else coalesce((
        select jsonb_agg(to_jsonb(n)-'family_id' order by n.pinned desc,n.updated_at desc,n.id)
          from visible n where not n.archived),'[]') end,
      'history_count',case when p_chat then 0 else (select count(*) from visible n where n.archived) end,
      'history_categories',case when p_chat then '[]'::jsonb else coalesce((
        select jsonb_agg(distinct n.category) from visible n where n.archived and n.category<>''),'[]') end,
      'unread_count',(select count(*) from unread),
      'inbox',case when p_chat then '[]'::jsonb else coalesce((
        select jsonb_agg(jsonb_build_object('id',u.id,'title',u.title,'actor',u.actor_id,
          'at',u.completed_at,'read',false,'total',u.total)) from unread u where not u.archived),'[]') end,
      'shares',case when not p_chat then '{}'::jsonb else coalesce((
        select jsonb_object_agg(s.message_id,jsonb_build_object(
          'id',n.id,'title',n.title,'total',jsonb_array_length(n.items),
          'done',(select count(*) from jsonb_array_elements(n.items) e where e ? 'by')))
          from note_shares s join visible n on n.id=s.note_id
          join message_recipients r on r.message_id=s.message_id and r.member_id=m.id
          join messages msg on msg.id=s.message_id and msg.deleted_at is null),'{}') end)
    when 'item' then jsonb_build_object(
      'notes',coalesce((select jsonb_agg(to_jsonb(n)-'family_id') from visible n where n.id=target),'[]'),
      'inbox',coalesce((select jsonb_agg(jsonb_build_object('id',u.id,'title',u.title,'actor',u.actor_id,
        'at',u.completed_at,'read',false,'total',u.total)) from unread u where u.id=target),'[]'))
    when 'history' then coalesce((
      select jsonb_agg(jsonb_build_object('id',n.id,'day',n.day,'title',n.title,'sticker',n.sticker,
        'total',jsonb_array_length(n.items),'missed',cardinality(n.missed_days),
        'checked',(select count(*) from jsonb_array_elements(n.items) e where e ? 'by')) order by n.day desc,n.id desc)
      from (
        select f.* from visible f where f.archived
          and (cursor_day is null or (f.day,f.id)<(cursor_day,cursor_id))
          and (p_page->>'category' is null or f.category=p_page->>'category')
          and (term='' or strpos(lower(f.title),term)>0 or strpos(lower(f.body),term)>0
            or strpos(lower(f.category),term)>0 or (p_page->'labels') ? f.category
            or exists(select from jsonb_array_elements(f.items) e where strpos(lower(e->>'text'),term)>0))
        order by f.day desc,f.id desc limit 31
      ) n),'[]')
    when 'activity' then coalesce((
      select jsonb_agg(jsonb_build_object(
        'note',jsonb_build_object('id',v.id,'title',v.title,'sticker',v.sticker,'total',v.total),
        'at',v.completed_at,'actor',v.actor,'unread',v.is_unread,'lastItem',v.last_item
      ) order by v.completed_at desc,v.id desc)
      from (
        select n.id,n.title,n.sticker,n.completed_at,jsonb_array_length(n.items) as total,
          coalesce(c.actor_id,m.id) as actor,c.note_id is not null and c.read_at is null as is_unread,
          final.item->>'text' as last_item
        from visible n
        left join note_completions c on c.note_id=n.id and c.member_id=m.id and c.active and n.notify
        left join lateral (
          select e as item from jsonb_array_elements(n.items) with ordinality x(e,i)
          where (e->>'at')::timestamptz=n.completed_at order by i desc limit 1
        ) final on true
        where n.kind='list' and n.completed_at is not null
          and (cursor_time is null or (n.completed_at,n.id)<(cursor_time,cursor_id))
          and (c.note_id is not null or final.item->>'by'=m.id::text)
        order by n.completed_at desc,n.id desc limit 31
      ) v),'[]')
    end into result;

  if mode_name in ('board','item') then return result; end if;
  if jsonb_array_length(result)>30 then
    if mode_name='history' then
      next_page := jsonb_build_object('date',result#>>'{29,day}','id',result#>>'{29,id}');
    else
      next_page := jsonb_build_object('date',result#>>'{29,at}','id',result#>>'{29,note,id}');
    end if;
    result := result-30;
  end if;
  return jsonb_build_object('rows',result,'next',next_page);
end $$;
revoke all on function list_note_board(uuid,text,boolean,jsonb) from public,anon,authenticated;
grant execute on function list_note_board(uuid,text,boolean,jsonb) to anon,authenticated;

insert into app_schema_migrations(version,name,description)
values ('20261227_notes_paging','notes_paging','Paged note history and completion activity with compact recurrence gaps')
on conflict (version) do nothing;
notify pgrst, 'reload schema';
