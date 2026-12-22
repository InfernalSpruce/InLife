begin;
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

alter table public.inlife_page_shares
  add column if not exists selected_children text[],
  add column if not exists password_protected boolean not null default false;

create table if not exists public.inlife_share_passwords (
  token uuid primary key references public.inlife_page_shares(token) on delete cascade,
  password_hash text not null,
  window_start timestamptz not null default clock_timestamp(),
  attempts integer not null default 0
);
revoke all on public.inlife_share_passwords from public, anon, authenticated;
alter table public.inlife_share_passwords enable row level security;

create or replace function public.guard_inlife_share_selection()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if new.selected_children is not null and
    new.document->>'selectionVersion' is distinct from '1' then
    raise exception 'Update InLife before republishing a restricted page';
  end if;
  return new;
end;
$$;
drop trigger if exists inlife_share_selection on public.inlife_page_shares;
create trigger inlife_share_selection before insert or update on public.inlife_page_shares
  for each row execute function public.guard_inlife_share_selection();

create or replace function public.save_inlife_share_access(
  target_space text, target_page text, target_token uuid, previous_sync text,
  published jsonb, child_ids text[], password_action text, new_password text
)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  owner uuid := auth.uid();
  saved uuid;
begin
  if owner is null then raise insufficient_privilege; end if;
  if password_action is null or password_action not in ('keep', 'set', 'remove') or
    (password_action = 'set' and (new_password is null or char_length(new_password) < 8 or octet_length(new_password) > 72 or btrim(new_password) = '')) then
    raise exception 'Invalid publication password';
  end if;
  if target_token is null then
    insert into public.inlife_page_shares (owner_id, space_id, page_id, include_children, selected_children, document, password_protected)
      values (owner, target_space, target_page, coalesce(cardinality(child_ids), 0) > 0, child_ids, published, password_action = 'set')
      on conflict (owner_id, space_id, page_id) do nothing returning token into saved;
  else
    update public.inlife_page_shares as s
      set document = published, selected_children = child_ids, include_children = coalesce(cardinality(child_ids), 0) > 0,
        password_protected = case password_action when 'set' then true when 'remove' then false else s.password_protected end
      where s.owner_id = owner and s.space_id = target_space and s.page_id = target_page and s.token = target_token
        and (s.document->>'syncId') is not distinct from previous_sync
      returning s.token into saved;
  end if;
  if saved is not null and password_action = 'set' then
    insert into public.inlife_share_passwords (token, password_hash)
      values (saved, extensions.crypt(new_password, extensions.gen_salt('bf', 11)))
      on conflict (token) do update set password_hash = excluded.password_hash, attempts = 0, window_start = clock_timestamp();
  elsif saved is not null and password_action = 'remove' then
    delete from public.inlife_share_passwords as p where p.token = saved;
  end if;
  return saved;
end;
$$;
revoke all on function public.save_inlife_share_access(text,text,uuid,text,jsonb,text[],text,text) from public, anon;
grant execute on function public.save_inlife_share_access(text,text,uuid,text,jsonb,text[],text,text) to authenticated;

create or replace function public.read_inlife_share(share_token uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select s.document from public.inlife_page_shares as s
    where s.token = share_token and not s.password_protected and not exists (
      select 1 from public.inlife_share_passwords as p where p.token = s.token
    );
$$;

create or replace function public.read_inlife_share_access(share_token uuid, share_password text default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  snapshot jsonb;
  is_protected boolean;
  verifier text;
  attempts_now integer;
  checked_at timestamptz := clock_timestamp();
begin
  select s.document, s.password_protected, p.password_hash into snapshot, is_protected, verifier
    from public.inlife_page_shares as s
    left join public.inlife_share_passwords as p on p.token = s.token
    where s.token = share_token for share of s;
  if not found then return jsonb_build_object('status', 'missing'); end if;
  if verifier is null and not is_protected then return jsonb_build_object('status', 'ok', 'document', snapshot); end if;
  if share_password is null or verifier is null then return jsonb_build_object('status', 'locked'); end if;
  if char_length(share_password) < 8 or octet_length(share_password) > 72 then return jsonb_build_object('status', 'invalid'); end if;

  update public.inlife_share_passwords as p
    set attempts = case when p.window_start <= checked_at - interval '1 minute' then 1 else p.attempts + 1 end,
        window_start = case when p.window_start <= checked_at - interval '1 minute' then checked_at else p.window_start end
    where p.token = share_token
      and (p.attempts < 12 or p.window_start <= checked_at - interval '1 minute')
    returning p.attempts into attempts_now;
  if not found then return jsonb_build_object('status', 'limited'); end if;
  if extensions.crypt(share_password, verifier) <> verifier then return jsonb_build_object('status', 'invalid'); end if;
  return jsonb_build_object('status', 'ok', 'document', snapshot);
end;
$$;
revoke all on function public.read_inlife_share_access(uuid,text) from public;
grant execute on function public.read_inlife_share_access(uuid,text) to anon, authenticated;
notify pgrst, 'reload schema';
commit;
