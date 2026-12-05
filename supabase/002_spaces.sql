begin;

create table public.listva_spaces (
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id text not null check (id = 'main' or id ~ '^space-[0-9a-f-]{36}$'),
  name text not null check (char_length(btrim(name)) between 1 and 70),
  revision bigint not null default 1 check (revision > 0),
  document jsonb not null default '{"schema":1,"pages":[],"databases":[]}'::jsonb
    check (jsonb_typeof(document) = 'object' and document @> '{"schema":1}'),
  primary key (owner_id, id)
);

alter table public.listva_spaces enable row level security;
revoke all on public.listva_spaces from public, anon, authenticated;
grant select, insert, update on public.listva_spaces to authenticated;
create policy "Read own Listva spaces" on public.listva_spaces for select to authenticated
  using ((select auth.uid()) = owner_id);
create policy "Insert own Listva spaces" on public.listva_spaces for insert to authenticated
  with check ((select auth.uid()) = owner_id);
create policy "Update own Listva spaces" on public.listva_spaces for update to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);

insert into public.listva_spaces (owner_id, id, name)
select owner_id, 'main', left(document ->> 'mainName', 70)
from public.workspaces
where nullif(btrim(document ->> 'mainName'), '') is not null
on conflict (owner_id, id) do nothing;

insert into public.listva_spaces (owner_id, id, name, revision, document)
select workspace.owner_id, item.id, left(item.name, 70), item.revision, item.document
from public.workspaces workspace
cross join lateral jsonb_to_recordset(
  case when jsonb_typeof(workspace.document -> 'spaces') = 'array'
    then workspace.document -> 'spaces' else '[]'::jsonb end
) as item(id text, name text, revision bigint, document jsonb)
where item.id ~ '^space-[0-9a-f-]{36}$' and nullif(btrim(item.name), '') is not null
  and item.revision > 0 and item.document @> '{"schema":1}'
on conflict (owner_id, id) do nothing;

notify pgrst, 'reload schema';
commit;
