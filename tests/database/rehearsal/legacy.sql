create temporary table legacy_test(id uuid, ticket text);
do $$
declare f uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); t text:=gen_random_uuid()::text;
begin
 insert into families(id,name,family_code,admin_password_hash)
 values(f,'Rehearsal',upper(left(replace(gen_random_uuid()::text,'-',''),8)),hash_secret(gen_random_uuid()::text));
 insert into family_members(id,family_id,nickname,role,member_token_hash,access_token_hash,is_admin)
 values(m,f,'Legacy','child',hash_secret(t),hash_secret(t),false);
 insert into legacy_test values(m,t);
end $$;
