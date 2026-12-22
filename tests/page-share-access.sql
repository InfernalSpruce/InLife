do $$
begin
  if (select count(*) from pg_catalog.pg_roles where rolname in ('anon','authenticated')) <> 2 then
    raise exception 'Missing test roles';
  end if;
end $$;

begin;
insert into auth.users (id) values
 ('10000000-0000-4000-8000-000000000001'),
 ('10000000-0000-4000-8000-000000000002');
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001', true);
set local role authenticated;
select set_config('inlife.test_share', public.save_inlife_share_access('fixture-space','root',null,null,
 '{"root":"root","syncId":"one","selectionVersion":1,"pages":[{"id":"root","title":"Private fixture"}]}',
 array['child'], 'set', 'first test password')::text, true);
reset role;

do $$
declare t uuid := current_setting('inlife.test_share')::uuid;
begin
  if not exists (select 1 from public.inlife_page_shares where token=t and selected_children=array['child'] and password_protected)
    then raise exception 'Settings were not saved'; end if;
  if not exists (select 1 from public.inlife_share_passwords where token=t and password_hash like '$2a$11$%')
    then raise exception 'Password was not stored as bcrypt'; end if;
end $$;

set local role anon;
do $$
declare t uuid := current_setting('inlife.test_share')::uuid;
  answer jsonb;
begin
  if public.read_inlife_share(t) is not null then raise exception 'Legacy endpoint exposed protected data'; end if;
  answer := public.read_inlife_share_access(t);
  if answer <> '{"status":"locked"}'::jsonb then raise exception 'Locked response exposed data'; end if;
  answer := public.read_inlife_share_access(t, 'different test password');
  if answer <> '{"status":"invalid"}'::jsonb then raise exception 'Wrong password exposed data'; end if;
  answer := public.read_inlife_share_access(t, 'first test password');
  if answer#>>'{document,pages,0,title}' is distinct from 'Private fixture' then raise exception 'Correct password failed'; end if;
  if has_table_privilege('public.inlife_share_passwords','select') then raise exception 'Visible password verifier'; end if;
  for i in 1..10 loop
    perform public.read_inlife_share_access(t, 'different test password');
  end loop;
  if public.read_inlife_share_access(t,'first test password') <> '{"status":"limited"}'::jsonb
    then raise exception 'Attempt limit not enforced'; end if;
end $$;
reset role;

select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002', true);
set local role authenticated;
do $$
declare t uuid := current_setting('inlife.test_share')::uuid;
begin
  if public.save_inlife_share_access('fixture-space','root',t,'one',
    '{"syncId":"two","selectionVersion":1}', '{}', 'remove', null) is not null
    then raise exception 'Other account can modify share'; end if;
end $$;
reset role;

select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001', true);
set local role authenticated;
do $$
declare t uuid := current_setting('inlife.test_share')::uuid;
begin
  begin
    update public.inlife_page_shares set document = '{"syncId":"old-client"}' where token=t;
    raise exception 'Legacy update was allowed';
  exception when raise_exception then
    if sqlerrm <> 'Update InLife before republishing a restricted page' then raise; end if;
  end;
  if public.save_inlife_share_access('fixture-space','root',t,'stale',
    '{"syncId":"two","selectionVersion":1}', '{}', 'remove', null) is not null
    then raise exception 'Stale update changed settings'; end if;
  if public.save_inlife_share_access('fixture-space','root',t,'one',
    '{"syncId":"two","selectionVersion":1}', '{}', 'set', 'second test password') is distinct from t
    then raise exception 'Password rotation failed'; end if;
end $$;
reset role;

set local role anon;
do $$
declare t uuid := current_setting('inlife.test_share')::uuid;
begin
  if public.read_inlife_share_access(t,'first test password') <> '{"status":"invalid"}'::jsonb or
    public.read_inlife_share_access(t,'second test password')->>'status' is distinct from 'ok'
    then raise exception 'Password rotation has no effect'; end if;
end $$;
reset role;

set local role authenticated;
select public.save_inlife_share_access('fixture-space','root',current_setting('inlife.test_share')::uuid,'two',
  '{"syncId":"three","selectionVersion":1}', '{}', 'remove', null);
reset role;
set local role anon;
do $$
declare t uuid := current_setting('inlife.test_share')::uuid;
begin
  if public.read_inlife_share(t)->>'syncId' is distinct from 'three' then raise exception 'Password removal failed'; end if;
end $$;
reset role;
rollback;
