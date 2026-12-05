create table if not exists public.inlife_feedback (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  kind text not null check (kind in ('bug', 'idea')),
  message text not null check (char_length(message) between 8 and 1800),
  device_id uuid not null
);

alter table public.inlife_feedback enable row level security;
revoke all on public.inlife_feedback from public, anon, authenticated;
create index if not exists inlife_feedback_time_idx on public.inlife_feedback (created_at desc);
create index if not exists inlife_feedback_device_time_idx on public.inlife_feedback (device_id, created_at desc);

create or replace function public.send_inlife_feedback(feedback_kind text, feedback_message text, sender_device uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  content text := btrim(feedback_message);
begin
  if feedback_kind is null or feedback_kind not in ('bug', 'idea') or content is null
     or char_length(content) not between 8 and 1800 or sender_device is null then
    return false;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(804461199);
  if (select count(*) from public.inlife_feedback where created_at > now() - interval '1 minute') >= 12
     or (select count(*) from public.inlife_feedback where device_id = sender_device and created_at > now() - interval '30 minutes') >= 3 then
    return false;
  end if;
  insert into public.inlife_feedback(kind, message, device_id) values (feedback_kind, content, sender_device);
  return true;
end;
$$;

revoke all on function public.send_inlife_feedback(text, text, uuid) from public;
grant execute on function public.send_inlife_feedback(text, text, uuid) to anon, authenticated;
