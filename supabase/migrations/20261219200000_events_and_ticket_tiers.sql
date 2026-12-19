-- Organizer-managed events and ticket prices.
--
-- Any logged-in user can create an event and becomes its organizer. Only the
-- organizer can change that event and its ticket tiers (names, prices,
-- capacity, on-sale flag). Logged-in buyers can read everything. mpesa-stk
-- reads the price from ticket_tiers with the service role and never trusts the
-- amount sent by the app.
--
-- payments.event_id / payments.tier_id (text) hold these uuids as text; that
-- existing table is left unchanged.

create table public.events (
  id            uuid        not null default gen_random_uuid(),
  organizer_id  uuid        not null default auth.uid(),
  name          text        not null,
  venue         text        not null,
  starts_at     timestamptz not null,
  doors_note    text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),

  constraint events_pkey primary key (id),
  constraint events_organizer_id_fkey
    foreign key (organizer_id) references auth.users (id) on delete cascade,
  constraint events_name_check check (char_length(name) between 1 and 120),
  constraint events_venue_check check (char_length(venue) between 1 and 120),
  constraint events_doors_note_check check (doors_note is null or char_length(doors_note) <= 60)
);

create index events_organizer_id_idx on public.events using btree (organizer_id);
create index events_starts_at_idx on public.events using btree (starts_at);

create table public.ticket_tiers (
  id              uuid        not null default gen_random_uuid(),
  event_id        uuid        not null,
  name            text        not null,
  description     text        not null default '',
  perks           text[]      not null default '{}',
  -- Whole KES. M-Pesa STK push accepts 1 to 150,000 per transaction; the
  -- platform fee and quantity are added on top, and mpesa-stk re-checks the total.
  price           integer     not null,
  -- null = unlimited
  quantity_total  integer,
  is_on_sale      boolean     not null default true,
  sort_order      integer     not null default 0,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),

  constraint ticket_tiers_pkey primary key (id),
  constraint ticket_tiers_event_id_fkey
    foreign key (event_id) references public.events (id) on delete cascade,
  constraint ticket_tiers_name_check check (char_length(name) between 1 and 60),
  constraint ticket_tiers_description_check check (char_length(description) <= 200),
  constraint ticket_tiers_perks_check check (cardinality(perks) <= 6),
  constraint ticket_tiers_price_check check (price between 1 and 150000),
  constraint ticket_tiers_quantity_total_check check (quantity_total is null or quantity_total > 0)
);

create index ticket_tiers_event_id_idx on public.ticket_tiers using btree (event_id);

create trigger events_updated_at
  before update on public.events
  for each row execute function public.set_updated_at();

create trigger ticket_tiers_updated_at
  before update on public.ticket_tiers
  for each row execute function public.set_updated_at();

-- ── Row level security ───────────────────────────────────────────────────
alter table public.events enable row level security;
alter table public.ticket_tiers enable row level security;

create policy "logged-in users read events"
  on public.events for select to authenticated
  using (true);

create policy "organizers create their own events"
  on public.events for insert to authenticated
  with check (organizer_id = (select auth.uid()));

create policy "organizers update their own events"
  on public.events for update to authenticated
  using (organizer_id = (select auth.uid()))
  with check (organizer_id = (select auth.uid()));

create policy "organizers delete their own events"
  on public.events for delete to authenticated
  using (organizer_id = (select auth.uid()));

create policy "logged-in users read ticket tiers"
  on public.ticket_tiers for select to authenticated
  using (true);

-- The check on event ownership applies to both the old and new row, so a
-- tier can't be moved onto someone else's event.
create policy "organizers create tiers on their events"
  on public.ticket_tiers for insert to authenticated
  with check (exists (
    select 1 from public.events e
    where e.id = event_id and e.organizer_id = (select auth.uid())
  ));

create policy "organizers update tiers on their events"
  on public.ticket_tiers for update to authenticated
  using (exists (
    select 1 from public.events e
    where e.id = event_id and e.organizer_id = (select auth.uid())
  ))
  with check (exists (
    select 1 from public.events e
    where e.id = event_id and e.organizer_id = (select auth.uid())
  ));

create policy "organizers delete tiers on their events"
  on public.ticket_tiers for delete to authenticated
  using (exists (
    select 1 from public.events e
    where e.id = event_id and e.organizer_id = (select auth.uid())
  ));

-- The project's default privileges give API roles no table access (see
-- 20261219190100), so grant explicitly. anon gets nothing.
grant select, insert, update, delete on table public.events to authenticated;
grant select, insert, update, delete on table public.ticket_tiers to authenticated;
grant select on table public.events to service_role;
grant select on table public.ticket_tiers to service_role;

-- ── Availability ─────────────────────────────────────────────────────────
-- Tickets left per tier, counting paid payments and pending ones from the
-- last 15 minutes (an STK prompt in progress holds its tickets). Runs as the
-- owner so buyers learn only counts, never other people's payments.
-- remaining is null for unlimited tiers.
create or replace function public.ticket_tier_availability(p_tier_ids uuid[])
returns table (tier_id uuid, remaining integer)
language sql
stable
security definer
set search_path = ''
as $$
  select
    t.id,
    case
      when t.quantity_total is null then null
      else greatest(
        t.quantity_total - coalesce((
          select sum(coalesce(p.quantity, 1))
          from public.payments p
          where p.tier_id = t.id::text
            and (
              p.status = 'paid'
              or (p.status = 'pending' and p.created_at > now() - interval '15 minutes')
            )
        ), 0),
        0
      )::integer
    end
  from public.ticket_tiers t
  where t.id = any (p_tier_ids)
$$;

revoke all on function public.ticket_tier_availability(uuid[]) from public, anon;
grant execute on function public.ticket_tier_availability(uuid[]) to authenticated, service_role;
