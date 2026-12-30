-- Member data is exposed only through authorized RPCs and server routes.
drop policy if exists "members are readable by anon" on public.family_members;
revoke all on table public.family_members from public, anon, authenticated;
