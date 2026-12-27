-- Family notes. A checklist occurrence has its own id. The author is always
-- included. audience NULL means the family, '{}' means the author alone.
create table if not exists family_notes (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references families on delete cascade,
  author_id uuid not null references family_members on delete cascade,
  kind text not null check (kind in ('text','list','template')),
  title text not null check (length(title) <= 100),
  body text not null default '' check (length(body) <= 5000),
  items jsonb not null default '[]' check (jsonb_array_length(items) <= 80),
  audience uuid[],
  category text not null default '' check (length(category) <= 16),
  color smallint not null check (color between 0 and 5),
  sticker text not null check (sticker in ('','bag','cat','berry','book','sprout','trip')),
  pinned boolean not null default false,
  notify boolean not null default true,
  weekdays int[] not null default '{}',
  zone text not null,
  day date not null,
  series_id uuid not null default gen_random_uuid(),
  archived boolean not null default false,
  revision int not null default 1,
  completed_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (series_id, day),
  check (kind <> 'template' or audience = '{}'::uuid[] and audience is not null)
);
create index if not exists family_notes_board_idx on family_notes(family_id,archived,updated_at desc);
create unique index if not exists family_notes_live_idx on family_notes(series_id) where not archived;

create table if not exists note_completions (
  note_id uuid references family_notes on delete cascade,
  member_id uuid references family_members on delete cascade,
  actor_id uuid not null references family_members on delete cascade,
  completed_at timestamptz not null default now(),
  active boolean not null default true,
  read_at timestamptz,
  claimed_at timestamptz,
  pushed_at timestamptz,
  primary key(note_id,member_id)
);
create index if not exists note_inbox_idx on note_completions(member_id,completed_at desc) where active;

-- The cached message contains a marker only. Resolve the actual card with
-- the current membership, recipient and note grants on every board read.
create table if not exists note_shares (
  message_id uuid primary key references messages on delete cascade deferrable initially deferred,
  note_id uuid not null references family_notes on delete cascade
);
create index if not exists note_shares_note_idx on note_shares(note_id);

-- No member, family, document id or content is published to anonymous sockets.
create table if not exists note_topics (
  member_id uuid primary key references family_members on delete cascade,
  topic uuid unique not null default gen_random_uuid()
);
create table if not exists note_signals (
  topic uuid primary key references note_topics(topic) on delete cascade,
  nonce uuid not null default gen_random_uuid()
);
alter table family_notes enable row level security;
alter table note_completions enable row level security;
alter table note_shares enable row level security;
alter table note_topics enable row level security;
alter table note_signals enable row level security;
revoke all on family_notes, note_completions, note_shares, note_topics, note_signals from public, anon, authenticated;
grant select on note_signals to anon, authenticated;
grant select, update on note_completions to service_role;
drop policy if exists note_invalidation on note_signals;
create policy note_invalidation on note_signals for select to anon, authenticated using (true);
do $$
begin
  if exists(select from pg_publication where pubname='supabase_realtime')
    and not exists(select from pg_publication_tables where pubname='supabase_realtime'
                   and schemaname='public' and tablename='note_signals') then
    alter publication supabase_realtime add table public.note_signals;
  end if;
end $$;

create or replace function signal_note_readers(p_family uuid, p_readers uuid[])
returns void language sql security definer set search_path = public, extensions as $$
  update note_signals s set nonce=gen_random_uuid()
    from note_topics t join family_members m on m.id=t.member_id
   where s.topic=t.topic and m.family_id=p_family
     and (p_readers is null or m.id=any(p_readers));
$$;
revoke all on function signal_note_readers(uuid,uuid[]) from public,anon,authenticated;

-- Revalidate visible cards and the reader's access when a member leaves.
create or replace function invalidate_note_membership()
returns trigger language plpgsql security definer set search_path = public, extensions as $$
begin
  perform signal_note_readers(new.family_id,null);
  return new;
end $$;
revoke all on function invalidate_note_membership() from public,anon,authenticated;
drop trigger if exists note_membership_updated on family_members;
create trigger note_membership_updated after update of status on family_members
  for each row when (old.status is distinct from new.status) execute function invalidate_note_membership();

-- Rotate at local midnight, under a row lock. No device writes its own
-- calendar, ticks or completion identity. A missed day remains in history.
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
        insert into family_notes(family_id,author_id,kind,title,items,audience,category,color,sticker,
          pinned,notify,weekdays,zone,day,series_id)
        values(n.family_id,n.author_id,'list',n.title,fresh,n.audience,n.category,n.color,n.sticker,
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
      'topic',channel_id,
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

-- Run between the existing recipient (10) and realtime (20) triggers.
-- Fail closed if the marker does not have an authorized share.
create or replace function restrict_note_share()
returns trigger language plpgsql security definer set search_path = public, extensions as $$
begin
  delete from message_recipients r where r.message_id=new.id and not exists (
    select from note_shares s join family_notes f on f.id=s.note_id
    where s.message_id=new.id and f.family_id=new.family_id and f.author_id=new.sender_member_id
      and (r.member_id=f.author_id or f.audience is null or r.member_id=any(f.audience))
  );
  return new;
end $$;
revoke all on function restrict_note_share() from public,anon,authenticated;
drop trigger if exists trg_15_restrict_note_share on messages;
create trigger trg_15_restrict_note_share after insert on messages for each row
  when (new.system_event_payload->>'note_share'='true') execute function restrict_note_share();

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
begin
  select * into m from current_member_from_token(p_member_id,p_member_token);
  if not found then raise exception 'unauthorized'; end if;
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
    n.kind := p_data->>'kind';
    n.title := trim(coalesce(p_data->>'title',''));
    n.body := case when n.kind='text' then trim(coalesce(p_data->>'body','')) else '' end;
    n.category := trim(coalesce(p_data->>'category',''));
    n.color := (p_data->>'color')::smallint;
    n.sticker := coalesce(p_data->>'sticker','');
    n.pinned := coalesce((p_data->>'pinned')::boolean,false);
    n.notify := n.kind='list' and coalesce((p_data->>'notify')::boolean,true);
    if (n.revision>0 and n.kind<>original.kind) or (n.kind='text' and n.title='' and n.body='')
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
    if n.revision=0 then
      insert into family_notes(id,family_id,author_id,kind,title,body,items,audience,category,color,sticker,
        pinned,notify,weekdays,zone,day,series_id)
      values(n.id,m.family_id,m.id,n.kind,n.title,n.body,n.items,n.audience,n.category,n.color,n.sticker,
        n.pinned,n.notify,n.weekdays,n.zone,n.day,n.series_id);
    else
      -- A new grant never retroactively gives access to older occurrences.
      if n.audience is not null and n.audience is distinct from original.audience then
        update family_notes f set audience=array(
          select x from unnest(n.audience) x where f.audience is null or x=any(f.audience))
          where f.series_id=n.series_id and f.archived;
      end if;
      update family_notes set title=n.title,body=n.body,items=n.items,audience=n.audience,category=n.category,
        color=n.color,sticker=n.sticker,pinned=n.pinned,notify=n.notify,weekdays=n.weekdays,day=n.day,
        revision=revision+1,updated_at=now(),
        completed_at=case when not exists(select from jsonb_array_elements(n.items) e where not e ? 'by')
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

-- Server-only delivery lease. The browser cannot supply a target, title or body.
create or replace function claim_note_push(p_note_id uuid default null,p_actor_id uuid default null)
returns table(note_id uuid, member_id uuid, family_id uuid, claimed_at timestamptz)
language sql security definer set search_path = public, extensions as $$
  with candidates as (
    select c.note_id,c.member_id,n.family_id
    from note_completions c join family_notes n on n.id=c.note_id
    join family_members m on m.id=c.member_id and m.status='active' and m.family_id=n.family_id
    join family_members a on a.id=c.actor_id and a.status='active' and a.family_id=n.family_id
    join family_members owner on owner.id=n.author_id and owner.status='active' and owner.family_id=n.family_id
    where c.active and c.read_at is null and c.pushed_at is null and c.actor_id<>c.member_id
      and n.notify and n.completed_at is not null and c.completed_at>now()-interval '20 minutes'
      and (c.claimed_at is null or c.claimed_at<now()-interval '90 seconds')
      and (m.id=n.author_id or n.audience is null or m.id=any(n.audience))
      and (p_note_id is null or n.id=p_note_id) and (p_actor_id is null or a.id=p_actor_id)
    order by c.completed_at limit 80 for update of c skip locked
  )
  update note_completions c set claimed_at=now() from candidates q
   where c.note_id=q.note_id and c.member_id=q.member_id
   returning c.note_id,c.member_id,q.family_id,c.claimed_at;
$$;
revoke all on function claim_note_push(uuid,uuid) from public,anon,authenticated;
grant execute on function claim_note_push(uuid,uuid) to service_role;

insert into app_schema_migrations(version,name,description)
values ('20261227_family_notes','family_notes','Member-scoped notes, recurring checklists and completion notifications')
on conflict (version) do nothing;
