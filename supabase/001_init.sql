create table public.workspaces (
  owner_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  revision bigint not null default 1 check (revision > 0),
  document jsonb not null check (jsonb_typeof(document) = 'object' and document @> '{"schema": 1}'),
  updated_at timestamptz not null default now()
);

alter table public.workspaces enable row level security;
revoke all on public.workspaces from anon, authenticated;
grant select, insert, update on public.workspaces to authenticated;
create policy "Read own workspace" on public.workspaces for select to authenticated
  using ((select auth.uid()) = owner_id);
create policy "Insert own workspace" on public.workspaces for insert to authenticated
  with check ((select auth.uid()) = owner_id);
create policy "Update own workspace" on public.workspaces for update to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);

create function public.save_listva_workspace(expected_revision bigint, next_document jsonb)
returns bigint language plpgsql security invoker set search_path = '' as $$
declare next_revision bigint;
begin
  if expected_revision is null then
    insert into public.workspaces (owner_id, document)
    values ((select auth.uid()), next_document)
    on conflict (owner_id) do nothing
    returning revision into next_revision;
  else
    update public.workspaces
    set revision = revision + 1, document = next_document, updated_at = now()
    where owner_id = (select auth.uid()) and revision = expected_revision
    returning revision into next_revision;
  end if;
  return next_revision;
end;
$$;

revoke all on function public.save_listva_workspace(bigint, jsonb) from public, anon;
grant execute on function public.save_listva_workspace(bigint, jsonb) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit)
values ('attachments', 'attachments', false, 20971520)
on conflict (id) do nothing;

create policy "Read own attachments" on storage.objects for select to authenticated
  using (bucket_id = 'attachments' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "Upload own attachments" on storage.objects for insert to authenticated
  with check (bucket_id = 'attachments' and (storage.foldername(name))[1] = (select auth.uid())::text);
