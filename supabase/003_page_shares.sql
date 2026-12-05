begin;
create table if not exists public.inlife_page_shares (
  token uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  space_id text not null,
  page_id text not null,
  include_children boolean not null default false,
  document jsonb not null check (jsonb_typeof(document) = 'object'),
  unique (owner_id, space_id, page_id)
);
alter table public.inlife_page_shares enable row level security;
revoke all on public.inlife_page_shares from public, anon, authenticated;
grant select, insert, update, delete on public.inlife_page_shares to authenticated;
create policy "Manage own InLife shares" on public.inlife_page_shares to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);

create or replace function public.read_inlife_share(share_token uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select document from public.inlife_page_shares where token = share_token;
$$;
revoke all on function public.read_inlife_share(uuid) from public;
grant execute on function public.read_inlife_share(uuid) to anon, authenticated;
notify pgrst, 'reload schema';
commit;
