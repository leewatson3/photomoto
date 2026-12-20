-- Push notifications: device tokens, per-user switches, and bookkeeping that
-- stops the same message notifying twice or a busy chat buzzing nonstop.

-- One row per device. A device that changes accounts moves to the new user,
-- which is why tokens are registered through register_push_token (it may
-- need to take over a row the caller doesn't own yet).
create table if not exists public.push_tokens (
  token       text        not null,
  user_id     uuid        not null,
  platform    text        not null,
  updated_at  timestamptz not null default now(),

  constraint push_tokens_pkey primary key (token),
  constraint push_tokens_user_id_fkey foreign key (user_id) references auth.users (id) on delete cascade,
  constraint push_tokens_platform_check check (platform in ('ios', 'android')),
  constraint push_tokens_token_check check (char_length(token) between 10 and 200)
);

create index if not exists push_tokens_user_id_idx on public.push_tokens using btree (user_id);

alter table public.push_tokens enable row level security;

create policy "users see their own devices"
  on public.push_tokens for select to authenticated
  using (user_id = (select auth.uid()));

grant select on table public.push_tokens to authenticated;

create or replace function public.register_push_token(p_token text, p_platform text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  insert into public.push_tokens (token, user_id, platform, updated_at)
  values (p_token, (select auth.uid()), p_platform, now())
  on conflict (token) do update
    set user_id = excluded.user_id, platform = excluded.platform, updated_at = now();
end;
$$;

revoke all on function public.register_push_token(text, text) from public, anon;
grant execute on function public.register_push_token(text, text) to authenticated;

create or replace function public.unregister_push_token(p_token text)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.push_tokens where token = p_token and user_id = (select auth.uid())
$$;

revoke all on function public.unregister_push_token(text) from public, anon;
grant execute on function public.unregister_push_token(text) to authenticated;

-- What each user wants to hear about. No row means everything on.
create table if not exists public.notification_prefs (
  user_id        uuid    not null,
  dms            boolean not null default true,
  event_chat     boolean not null default true,
  announcements  boolean not null default true,

  constraint notification_prefs_pkey primary key (user_id),
  constraint notification_prefs_user_id_fkey foreign key (user_id) references auth.users (id) on delete cascade
);

alter table public.notification_prefs enable row level security;

create policy "users read their notification settings"
  on public.notification_prefs for select to authenticated
  using (user_id = (select auth.uid()));

create policy "users create their notification settings"
  on public.notification_prefs for insert to authenticated
  with check (user_id = (select auth.uid()));

create policy "users change their notification settings"
  on public.notification_prefs for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

grant select, insert, update on table public.notification_prefs to authenticated;

-- Server-side only (no policies, no grants): which messages have been
-- announced already, and when each person last got a buzz for a chat.
create table if not exists public.push_log (
  kind     text        not null,
  ref_id   uuid        not null,
  sent_at  timestamptz not null default now(),

  constraint push_log_pkey primary key (kind, ref_id)
);

alter table public.push_log enable row level security;

create table if not exists public.push_throttle (
  user_id  uuid        not null,
  key      text        not null,
  last_at  timestamptz not null default now(),

  constraint push_throttle_pkey primary key (user_id, key),
  constraint push_throttle_user_id_fkey foreign key (user_id) references auth.users (id) on delete cascade
);

alter table public.push_throttle enable row level security;
