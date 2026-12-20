-- Profiles, richer events (description, category, cover, map pin), saved
-- events, Moto votes on photos, event group chat, organizer announcements,
-- direct messages, blocking and reporting. Also replaces the wide-open photo
-- policies (anyone, even logged out, could edit or delete any photo or file)
-- with owner-only ones.

-- ── Profiles ─────────────────────────────────────────────────────────────
create table public.profiles (
  id                 uuid        not null,
  display_name       text        not null default '',
  username           text,
  avatar_url         text,
  bio                text        not null default '',
  home_city          text        not null default '',
  interests          text[]      not null default '{}',
  -- Who may start a direct message with this user.
  dm_policy          text        not null default 'attendees',
  -- Listed under "Who's going" for events this user has tickets to.
  show_in_attendees  boolean     not null default true,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),

  constraint profiles_pkey primary key (id),
  constraint profiles_id_fkey foreign key (id) references auth.users (id) on delete cascade,
  constraint profiles_username_key unique (username),
  constraint profiles_display_name_check check (char_length(display_name) <= 60),
  constraint profiles_username_check check (username is null or username ~ '^[a-z0-9_]{3,20}$'),
  constraint profiles_bio_check check (char_length(bio) <= 160),
  constraint profiles_home_city_check check (char_length(home_city) <= 60),
  constraint profiles_interests_check check (cardinality(interests) <= 12),
  constraint profiles_dm_policy_check check (dm_policy in ('everyone', 'attendees', 'nobody'))
);

create trigger profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

-- A profile for every new account, named from the sign-up form.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, left(coalesce(new.raw_user_meta_data ->> 'full_name', ''), 60))
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

insert into public.profiles (id, display_name)
select u.id, left(coalesce(u.raw_user_meta_data ->> 'full_name', ''), 60)
from auth.users u
on conflict (id) do nothing;

alter table public.profiles enable row level security;

create policy "logged-in users read profiles"
  on public.profiles for select to authenticated
  using (true);

create policy "users update their own profile"
  on public.profiles for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

grant select, update on table public.profiles to authenticated;

-- ── Events: details and map pin ──────────────────────────────────────────
alter table public.events
  add column description text not null default '',
  add column category    text not null default 'other',
  add column cover_url   text,
  add column address     text not null default '',
  add column latitude    double precision,
  add column longitude   double precision,
  add constraint events_description_check check (char_length(description) <= 2000),
  add constraint events_category_check check (category in
    ('music', 'party', 'festival', 'arts', 'sports', 'food', 'comedy', 'tech', 'community', 'other')),
  add constraint events_address_check check (char_length(address) <= 200),
  add constraint events_location_check check (
    (latitude is null and longitude is null)
    or (latitude between -90 and 90 and longitude between -180 and 180)
  );

create index if not exists events_category_idx on public.events using btree (category);

-- ── Membership ───────────────────────────────────────────────────────────
-- The organizer, or anyone holding a paid ticket. Used by chat and the
-- attendee list. Runs as the owner so it can read payments.
create or replace function public.is_event_member(p_event_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.events e
    where e.id = p_event_id and e.organizer_id = (select auth.uid())
  ) or exists (
    select 1 from public.payments p
    where p.event_id = p_event_id::text
      and p.user_id = (select auth.uid())
      and p.status = 'paid'
  )
$$;

revoke all on function public.is_event_member(uuid) from public, anon;
grant execute on function public.is_event_member(uuid) to authenticated;

-- Number of people with paid tickets, per event, for "N going".
create or replace function public.event_going_counts(p_event_ids uuid[])
returns table (event_id uuid, going integer)
language sql
stable
security definer
set search_path = ''
as $$
  select e.id, coalesce((
    select sum(coalesce(p.quantity, 1))
    from public.payments p
    where p.event_id = e.id::text and p.status = 'paid'
  ), 0)::integer
  from public.events e
  where e.id = any (p_event_ids)
$$;

revoke all on function public.event_going_counts(uuid[]) from public, anon;
grant execute on function public.event_going_counts(uuid[]) to authenticated;

-- ── Blocking and reporting ───────────────────────────────────────────────
create table public.blocks (
  blocker_id  uuid        not null default auth.uid(),
  blocked_id  uuid        not null,
  created_at  timestamptz not null default now(),

  constraint blocks_pkey primary key (blocker_id, blocked_id),
  constraint blocks_blocker_id_fkey foreign key (blocker_id) references auth.users (id) on delete cascade,
  constraint blocks_blocked_id_fkey foreign key (blocked_id) references auth.users (id) on delete cascade,
  constraint blocks_not_self check (blocker_id <> blocked_id)
);

alter table public.blocks enable row level security;

create policy "users read their own blocks"
  on public.blocks for select to authenticated
  using (blocker_id = (select auth.uid()));

create policy "users block others"
  on public.blocks for insert to authenticated
  with check (blocker_id = (select auth.uid()));

create policy "users unblock"
  on public.blocks for delete to authenticated
  using (blocker_id = (select auth.uid()));

grant select, insert, delete on table public.blocks to authenticated;

-- True if either user has blocked the other.
create or replace function public.is_blocked_between(p_a uuid, p_b uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.blocks b
    where (b.blocker_id = p_a and b.blocked_id = p_b)
       or (b.blocker_id = p_b and b.blocked_id = p_a)
  )
$$;

revoke all on function public.is_blocked_between(uuid, uuid) from public, anon;
grant execute on function public.is_blocked_between(uuid, uuid) to authenticated;

-- Reports are write-only from the app; review them in the dashboard.
create table public.reports (
  id            uuid        not null default gen_random_uuid(),
  reporter_id   uuid        not null default auth.uid(),
  target_user   uuid,
  target_kind   text        not null,
  target_id     uuid,
  reason        text        not null,
  details       text        not null default '',
  created_at    timestamptz not null default now(),

  constraint reports_pkey primary key (id),
  constraint reports_reporter_id_fkey foreign key (reporter_id) references auth.users (id) on delete cascade,
  constraint reports_target_kind_check check (target_kind in ('user', 'event_message', 'dm_message', 'photo', 'event')),
  constraint reports_reason_check check (reason in ('spam', 'harassment', 'inappropriate', 'scam', 'other')),
  constraint reports_details_check check (char_length(details) <= 500)
);

alter table public.reports enable row level security;

create policy "users file reports"
  on public.reports for insert to authenticated
  with check (reporter_id = (select auth.uid()));

grant insert on table public.reports to authenticated;

-- ── Saved events ─────────────────────────────────────────────────────────
create table public.event_saves (
  user_id     uuid        not null default auth.uid(),
  event_id    uuid        not null,
  created_at  timestamptz not null default now(),

  constraint event_saves_pkey primary key (user_id, event_id),
  constraint event_saves_user_id_fkey foreign key (user_id) references auth.users (id) on delete cascade,
  constraint event_saves_event_id_fkey foreign key (event_id) references public.events (id) on delete cascade
);

alter table public.event_saves enable row level security;

create policy "users read their saved events"
  on public.event_saves for select to authenticated
  using (user_id = (select auth.uid()));

create policy "users save events"
  on public.event_saves for insert to authenticated
  with check (user_id = (select auth.uid()));

create policy "users unsave events"
  on public.event_saves for delete to authenticated
  using (user_id = (select auth.uid()));

grant select, insert, delete on table public.event_saves to authenticated;

-- ── Photos: link to events, owner-only changes ───────────────────────────
alter table public.photos
  add column event_id uuid,
  add constraint photos_event_id_fkey
    foreign key (event_id) references public.events (id) on delete set null,
  add constraint photos_caption_check check (caption is null or char_length(caption) <= 500);

create index if not exists photos_event_id_idx on public.photos using btree (event_id);
create index if not exists photos_created_at_idx on public.photos using btree (created_at desc);

drop policy if exists "allow_delete" on public.photos;
drop policy if exists "allow_insert" on public.photos;
drop policy if exists "allow_inserts_for_authenticated" on public.photos;
drop policy if exists "allow_u[date" on public.photos;
drop policy if exists "allow_view" on public.photos;
drop policy if exists "delete_all" on public.photos;
drop policy if exists "insert_all" on public.photos;
drop policy if exists "select_all" on public.photos;
drop policy if exists "update_all" on public.photos;

alter table public.photos enable row level security;

create policy "logged-in users read photos"
  on public.photos for select to authenticated
  using (true);

create policy "users post their own photos"
  on public.photos for insert to authenticated
  with check (user_id = (select auth.uid()));

create policy "users edit their own photos"
  on public.photos for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "users delete their own photos"
  on public.photos for delete to authenticated
  using (user_id = (select auth.uid()));

revoke all on table public.photos from anon;
grant select, insert, update, delete on table public.photos to authenticated;

-- Storage: the bucket stays public for reading (image URLs are public), but
-- uploads, replacements and deletes are limited to the user's own folder,
-- <user id>/..., which is where the app already uploads.
drop policy if exists "allow delete 1io9m69_0" on storage.objects;
drop policy if exists "allow delete 1io9m69_1" on storage.objects;
drop policy if exists "allow update 1io9m69_0" on storage.objects;
drop policy if exists "allow uploads 1io9m69_0" on storage.objects;
drop policy if exists "storage_delete" on storage.objects;
drop policy if exists "storage_insert" on storage.objects;
drop policy if exists "storage_select" on storage.objects;
drop policy if exists "storage_update" on storage.objects;

create policy "photos bucket: anyone reads"
  on storage.objects for select
  using (bucket_id = 'photos');

create policy "photos bucket: users upload to their folder"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "photos bucket: users replace their files"
  on storage.objects for update to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'photos' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "photos bucket: users delete their files"
  on storage.objects for delete to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- ── Moto votes ───────────────────────────────────────────────────────────
-- 'moto' from the feed heart or a right swipe; 'skip' from a left swipe so
-- Review doesn't show the same photo again.
create table public.photo_votes (
  photo_id    uuid        not null,
  user_id     uuid        not null default auth.uid(),
  vote        text        not null,
  created_at  timestamptz not null default now(),

  constraint photo_votes_pkey primary key (photo_id, user_id),
  constraint photo_votes_photo_id_fkey foreign key (photo_id) references public.photos (id) on delete cascade,
  constraint photo_votes_user_id_fkey foreign key (user_id) references auth.users (id) on delete cascade,
  constraint photo_votes_vote_check check (vote in ('moto', 'skip'))
);

create index if not exists photo_votes_moto_idx on public.photo_votes using btree (photo_id) where vote = 'moto';

alter table public.photo_votes enable row level security;

create policy "users read their own votes"
  on public.photo_votes for select to authenticated
  using (user_id = (select auth.uid()));

create policy "users vote"
  on public.photo_votes for insert to authenticated
  with check (user_id = (select auth.uid()));

create policy "users change their vote"
  on public.photo_votes for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "users remove their vote"
  on public.photo_votes for delete to authenticated
  using (user_id = (select auth.uid()));

grant select, insert, update, delete on table public.photo_votes to authenticated;

create or replace function public.photo_moto_counts(p_photo_ids uuid[])
returns table (photo_id uuid, motos integer)
language sql
stable
security definer
set search_path = ''
as $$
  select v.photo_id, count(*)::integer
  from public.photo_votes v
  where v.photo_id = any (p_photo_ids) and v.vote = 'moto'
  group by v.photo_id
$$;

revoke all on function public.photo_moto_counts(uuid[]) from public, anon;
grant execute on function public.photo_moto_counts(uuid[]) to authenticated;

-- Most-loved photos from the last p_days days, for Highlights.
create or replace function public.top_photos(p_limit integer default 10, p_days integer default 30)
returns table (
  id uuid, user_id uuid, user_name text, initials text, caption text,
  event_name text, event_id uuid, image_url text, created_at timestamptz, motos integer
)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id, p.user_id, p.user_name, p.initials, p.caption,
         p.event_name, p.event_id, p.image_url, p.created_at,
         count(v.photo_id)::integer as motos
  from public.photos p
  left join public.photo_votes v on v.photo_id = p.id and v.vote = 'moto'
  where p.created_at > now() - make_interval(days => greatest(1, least(p_days, 365)))
  group by p.id
  order by motos desc, p.created_at desc
  limit greatest(1, least(p_limit, 50))
$$;

revoke all on function public.top_photos(integer, integer) from public, anon;
grant execute on function public.top_photos(integer, integer) to authenticated;

-- Motos the signed-in user's photos have received, for Profile.
create or replace function public.my_moto_count()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer
  from public.photo_votes v
  join public.photos p on p.id = v.photo_id
  where p.user_id = (select auth.uid()) and v.vote = 'moto'
$$;

revoke all on function public.my_moto_count() from public, anon;
grant execute on function public.my_moto_count() to authenticated;

-- ── Event group chat ─────────────────────────────────────────────────────
create table public.event_messages (
  id          uuid        not null default gen_random_uuid(),
  event_id    uuid        not null,
  user_id     uuid        not null default auth.uid(),
  body        text        not null,
  created_at  timestamptz not null default now(),

  constraint event_messages_pkey primary key (id),
  constraint event_messages_event_id_fkey foreign key (event_id) references public.events (id) on delete cascade,
  constraint event_messages_user_id_fkey foreign key (user_id) references auth.users (id) on delete cascade,
  constraint event_messages_body_check check (char_length(btrim(body)) between 1 and 1000)
);

create index if not exists event_messages_event_created_idx on public.event_messages using btree (event_id, created_at desc);

alter table public.event_messages enable row level security;

create policy "members read event chat"
  on public.event_messages for select to authenticated
  using ((select public.is_event_member(event_id)));

create policy "members post to event chat"
  on public.event_messages for insert to authenticated
  with check (user_id = (select auth.uid()) and (select public.is_event_member(event_id)));

-- Senders delete their own messages; organizers moderate their event's chat.
create policy "senders and organizers delete messages"
  on public.event_messages for delete to authenticated
  using (
    user_id = (select auth.uid())
    or exists (
      select 1 from public.events e
      where e.id = event_id and e.organizer_id = (select auth.uid())
    )
  );

grant select, insert, delete on table public.event_messages to authenticated;

-- ── Organizer announcements ──────────────────────────────────────────────
-- Public to every logged-in user: gate changes and delays help anyone heading there.
create table public.event_announcements (
  id          uuid        not null default gen_random_uuid(),
  event_id    uuid        not null,
  author_id   uuid        not null default auth.uid(),
  body        text        not null,
  created_at  timestamptz not null default now(),

  constraint event_announcements_pkey primary key (id),
  constraint event_announcements_event_id_fkey foreign key (event_id) references public.events (id) on delete cascade,
  constraint event_announcements_author_id_fkey foreign key (author_id) references auth.users (id) on delete cascade,
  constraint event_announcements_body_check check (char_length(btrim(body)) between 1 and 500)
);

create index if not exists event_announcements_event_created_idx on public.event_announcements using btree (event_id, created_at desc);

alter table public.event_announcements enable row level security;

create policy "logged-in users read announcements"
  on public.event_announcements for select to authenticated
  using (true);

create policy "organizers post announcements"
  on public.event_announcements for insert to authenticated
  with check (
    author_id = (select auth.uid())
    and exists (select 1 from public.events e where e.id = event_id and e.organizer_id = (select auth.uid()))
  );

create policy "organizers delete announcements"
  on public.event_announcements for delete to authenticated
  using (exists (select 1 from public.events e where e.id = event_id and e.organizer_id = (select auth.uid())));

grant select, insert, delete on table public.event_announcements to authenticated;

-- ── Who's going ──────────────────────────────────────────────────────────
-- Only members see the list, and only people who chose to be listed.
create or replace function public.event_attendees(p_event_id uuid)
returns table (user_id uuid, display_name text, username text, avatar_url text, is_organizer boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select pr.id, pr.display_name, pr.username, pr.avatar_url, (pr.id = e.organizer_id)
  from public.events e
  join public.profiles pr on pr.id = e.organizer_id
     or exists (
       select 1 from public.payments p
       where p.event_id = e.id::text and p.user_id = pr.id and p.status = 'paid'
     )
  where e.id = p_event_id
    and public.is_event_member(p_event_id)
    and (pr.show_in_attendees or pr.id = e.organizer_id or pr.id = (select auth.uid()))
    and not public.is_blocked_between(pr.id, (select auth.uid()))
  order by (pr.id = e.organizer_id) desc, pr.display_name
  limit 200
$$;

revoke all on function public.event_attendees(uuid) from public, anon;
grant execute on function public.event_attendees(uuid) to authenticated;

-- ── Direct messages ──────────────────────────────────────────────────────
-- One thread per pair; user_a is always the smaller uuid.
create table public.dm_threads (
  id               uuid        not null default gen_random_uuid(),
  user_a           uuid        not null,
  user_b           uuid        not null,
  created_at       timestamptz not null default now(),
  last_message_at  timestamptz not null default now(),

  constraint dm_threads_pkey primary key (id),
  constraint dm_threads_pair_key unique (user_a, user_b),
  constraint dm_threads_order_check check (user_a < user_b),
  constraint dm_threads_user_a_fkey foreign key (user_a) references auth.users (id) on delete cascade,
  constraint dm_threads_user_b_fkey foreign key (user_b) references auth.users (id) on delete cascade
);

create index if not exists dm_threads_user_b_idx on public.dm_threads using btree (user_b);

create table public.dm_messages (
  id          uuid        not null default gen_random_uuid(),
  thread_id   uuid        not null,
  sender_id   uuid        not null default auth.uid(),
  body        text        not null,
  created_at  timestamptz not null default now(),

  constraint dm_messages_pkey primary key (id),
  constraint dm_messages_thread_id_fkey foreign key (thread_id) references public.dm_threads (id) on delete cascade,
  constraint dm_messages_sender_id_fkey foreign key (sender_id) references auth.users (id) on delete cascade,
  constraint dm_messages_body_check check (char_length(btrim(body)) between 1 and 2000)
);

create index if not exists dm_messages_thread_created_idx on public.dm_messages using btree (thread_id, created_at desc);

alter table public.dm_threads enable row level security;
alter table public.dm_messages enable row level security;

create policy "participants read threads"
  on public.dm_threads for select to authenticated
  using ((select auth.uid()) in (user_a, user_b));

create policy "participants read messages"
  on public.dm_messages for select to authenticated
  using (exists (
    select 1 from public.dm_threads t
    where t.id = thread_id and (select auth.uid()) in (t.user_a, t.user_b)
  ));

-- Sending is refused once either side has blocked the other.
create policy "participants send messages"
  on public.dm_messages for insert to authenticated
  with check (
    sender_id = (select auth.uid())
    and exists (
      select 1 from public.dm_threads t
      where t.id = thread_id
        and (select auth.uid()) in (t.user_a, t.user_b)
        and not public.is_blocked_between(t.user_a, t.user_b)
    )
  );

create policy "senders delete their messages"
  on public.dm_messages for delete to authenticated
  using (sender_id = (select auth.uid()));

grant select on table public.dm_threads to authenticated;
grant select, insert, delete on table public.dm_messages to authenticated;

create or replace function public.dm_touch_thread()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.dm_threads set last_message_at = new.created_at where id = new.thread_id;
  return new;
end;
$$;

create trigger dm_messages_touch_thread
  after insert on public.dm_messages
  for each row execute function public.dm_touch_thread();

-- Opens (or finds) the thread with p_other, applying their dm_policy:
--   everyone  : anyone may message them
--   attendees : only people who share an event with them (ticket or organizer)
--   nobody    : no new threads (existing ones still work)
-- Returns { thread_id } or { error: 'self' | 'not_found' | 'blocked' | 'not_allowed' }.
create or replace function public.start_dm(p_other uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_me uuid := (select auth.uid());
  v_a uuid;
  v_b uuid;
  v_thread uuid;
  v_policy text;
begin
  if v_me is null then return jsonb_build_object('error', 'not_allowed'); end if;
  if p_other = v_me then return jsonb_build_object('error', 'self'); end if;

  select dm_policy into v_policy from public.profiles where id = p_other;
  if not found then return jsonb_build_object('error', 'not_found'); end if;
  if public.is_blocked_between(v_me, p_other) then return jsonb_build_object('error', 'blocked'); end if;

  v_a := least(v_me, p_other);
  v_b := greatest(v_me, p_other);
  select id into v_thread from public.dm_threads where user_a = v_a and user_b = v_b;
  if found then return jsonb_build_object('thread_id', v_thread); end if;

  if v_policy = 'nobody' then
    return jsonb_build_object('error', 'not_allowed');
  end if;

  if v_policy = 'attendees' and not exists (
    -- Events each user belongs to (organizer or paid ticket), intersected.
    select ev from (
      select e.id::text as ev from public.events e where e.organizer_id = v_me
      union select p.event_id from public.payments p where p.user_id = v_me and p.status = 'paid'
    ) mine
    where ev in (
      select e.id::text from public.events e where e.organizer_id = p_other
      union select p.event_id from public.payments p where p.user_id = p_other and p.status = 'paid'
    )
  ) then
    return jsonb_build_object('error', 'not_allowed');
  end if;

  insert into public.dm_threads (user_a, user_b) values (v_a, v_b)
  on conflict (user_a, user_b) do nothing
  returning id into v_thread;
  if v_thread is null then
    select id into v_thread from public.dm_threads where user_a = v_a and user_b = v_b;
  end if;
  return jsonb_build_object('thread_id', v_thread);
end;
$$;

revoke all on function public.start_dm(uuid) from public, anon;
grant execute on function public.start_dm(uuid) to authenticated;

-- ── Johnte usage ─────────────────────────────────────────────────────────
-- Written only by the johnte-chat function (service role) to cap daily use.
create table public.ai_usage (
  user_id   uuid    not null,
  day       date    not null default current_date,
  messages  integer not null default 0,

  constraint ai_usage_pkey primary key (user_id, day),
  constraint ai_usage_user_id_fkey foreign key (user_id) references auth.users (id) on delete cascade
);

alter table public.ai_usage enable row level security;
grant select, insert, update on table public.ai_usage to service_role;

-- The function reads these with the service role.
grant select on table public.profiles to service_role;
grant select on table public.event_announcements to service_role;

-- ── Realtime ─────────────────────────────────────────────────────────────
-- Row level security above decides who receives each change.
alter publication supabase_realtime add table public.event_messages;
alter publication supabase_realtime add table public.event_announcements;
alter publication supabase_realtime add table public.dm_messages;
