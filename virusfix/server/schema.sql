-- VirusFix OS accounts: the little that is kept besides the sign-in itself. Safe to run again.
-- Only the "account" function (service_role) reads or writes here; a signed-in person's own key cannot.

create table if not exists public.vf_alerts (
  user_id uuid primary key references auth.users (id) on delete cascade,
  enabled boolean not null default false,          -- off until the person turns it on (Law 25: privacy by default)
  updated_at timestamptz not null default now()
);

-- When a warning left and of which kind, for the sending limits. Never the text, the device or the app. Kept 30 days.
create table if not exists public.vf_sent (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null,
  at timestamptz not null default now()
);
create index if not exists vf_sent_user_at on public.vf_sent (user_id, at);
create index if not exists vf_sent_at on public.vf_sent (at);

alter table public.vf_alerts enable row level security;
alter table public.vf_sent enable row level security;
revoke all on public.vf_alerts, public.vf_sent from public, anon, authenticated;
grant select, insert, update, delete on public.vf_alerts, public.vf_sent to service_role;

-- Books one email if the limits allow it: its number, or null when the limit is reached. One at a time, so two
-- requests at the same moment cannot both take the last place.
create or replace function public.vf_take(p_user uuid, p_kind text, p_hour int, p_day int, p_all_day int)
returns bigint language plpgsql security definer set search_path = '' as $$
declare n bigint;
begin
  perform pg_advisory_xact_lock(7304119);
  delete from public.vf_sent where at < now() - interval '30 days';
  if (select count(*) from public.vf_sent where user_id = p_user and at > now() - interval '1 hour') >= p_hour
    or (select count(*) from public.vf_sent where user_id = p_user and at > now() - interval '1 day') >= p_day
    or (select count(*) from public.vf_sent where at > now() - interval '1 day') >= p_all_day then return null; end if;
  insert into public.vf_sent (user_id, kind) values (p_user, p_kind) returning id into n;
  return n;
end $$;
revoke all on function public.vf_take(uuid, text, int, int, int) from public, anon, authenticated;
grant execute on function public.vf_take(uuid, text, int, int, int) to service_role;

-- One fixed row that says nothing about anyone. awake.mjs reads it with the public key, to see that the database answers.
create table if not exists public.vf_awake (id int primary key check (id = 1));
insert into public.vf_awake values (1) on conflict do nothing;
alter table public.vf_awake enable row level security;
drop policy if exists vf_awake_read on public.vf_awake;
create policy vf_awake_read on public.vf_awake for select to anon using (true);
revoke all on public.vf_awake from public, anon, authenticated;
grant select on public.vf_awake to anon;
notify pgrst, 'reload schema';
