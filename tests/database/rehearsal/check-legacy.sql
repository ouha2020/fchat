do $$
declare r record;
begin
 select * into strict r from legacy_test;
 if exists(select 1 from member_consents where member_id=r.id) then raise exception 'unexpected backfill';end if;
 set local role anon;
 if not exists(select 1 from validate_member(r.id,r.ticket,null) where family_code='')
 or (member_privacy(r.id,r.ticket,'status')->>'confirmMedia') is distinct from 'true'
 then raise exception 'legacy session failure'; end if;
end $$;
