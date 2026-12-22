-- Run only against an isolated test database after applying supabase/*.sql.
begin;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000000001'),
  ('00000000-0000-4000-8000-000000000002');
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000001', true);

do $test$
declare
  first uuid := '00000000-0000-4000-8000-000000000011';
  lost uuid := '00000000-0000-4000-8000-000000000012';
  other uuid := '00000000-0000-4000-8000-000000000013';
  scope text := 'space-00000000-0000-4000-8000-000000000020';
  original jsonb := '{"schema":1,"mainRevision":1,"pages":[{"id":"a","title":"A"},{"id":"b","title":"B"}],"databases":[]}';
  patch_a jsonb := '{"mainRevision":2,"pages":{"changed":{"a":{"id":"a","title":"Offline edit"}}}}';
  patch_b jsonb := '{"mainRevision":3,"pages":{"changed":{"b":{"id":"b","title":"Later edit"}}}}';
  actual jsonb;
  revision integer;
  mutation uuid;
begin
  if public.save_inlife_workspace_v2('main', null, first, original, null) is distinct from 1 then
    raise exception 'Initial main save failed';
  end if;
  if public.save_inlife_workspace_v2('main', 1, lost, null, patch_a) is distinct from 2 or
     public.save_inlife_workspace_v2('main', 2, other, null, patch_b) is distinct from 3 then
    raise exception 'Independent main patches failed';
  end if;
  if public.save_inlife_workspace_v2('main', 1, lost, null, patch_a) is distinct from 2 then
    raise exception 'A later save hid the successful but unacknowledged main write';
  end if;
  select document into actual from public.workspaces;
  if actual->'pages' <> '[{"id":"a","title":"Offline edit"},{"id":"b","title":"Later edit"}]'::jsonb or
      actual->>'mainRevision' <> '3' then
    raise exception 'Retry rewrote previously committed changes';
  end if;
  if public.save_inlife_workspace_v2('main', 1, gen_random_uuid(), null, patch_a) is not null then
    raise exception 'An unrecognized stale request must not be accepted';
  end if;
  insert into public.listva_spaces (id, name, document) values (scope, 'Fixture only', original - 'mainRevision');
  if public.save_inlife_workspace_v2(scope, 1, lost, null, patch_a - 'mainRevision') is distinct from 2 or
     public.save_inlife_workspace_v2(scope, 2, other, null, patch_b - 'mainRevision') is distinct from 3 then
    raise exception 'Independent non-main patches failed';
  end if;
  if public.save_inlife_workspace_v2(scope, 1, lost, null, patch_a - 'mainRevision') is distinct from 2 then
    raise exception 'A later save hid the successful but unacknowledged non-main write';
  end if;
  if public.save_inlife_workspace_v2('main', 3, gen_random_uuid(), jsonb_set(actual - '_inlifeReceipts' - '_inlifeMutation', '{mainRevision}', '4'), null) is distinct from 4 or
     public.save_inlife_workspace_v2('main', 1, lost, null, patch_a) is distinct from 2 then
    raise exception 'Full replacement should preserve prior receipts';
  end if;
  for revision in 4..20 loop
    mutation := gen_random_uuid();
    if public.save_inlife_workspace_v2('main', revision, mutation, null, jsonb_set(patch_b, '{mainRevision}', to_jsonb(revision + 1))) is distinct from revision + 1 then
      raise exception 'Unexpected save failure while testing the retention limit';
    end if;
  end loop;
  if public.save_inlife_workspace_v2('main', 20, mutation, null, patch_b) is distinct from 21 or
     public.save_inlife_workspace_v2('main', 1, lost, null, patch_a) is not null then
    raise exception 'Recent receipts must be kept and old ones must expire';
  end if;
  perform set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000002', true);
  if exists (select from public.workspaces) or exists (select from public.listva_spaces) then
    raise exception 'A different account could see test documents';
  end if;
  if public.save_inlife_workspace_v2('main', 1, lost, null, patch_a) is not null then
    raise exception 'A different account received another account''s write receipt';
  end if;
end
$test$;
rollback;
