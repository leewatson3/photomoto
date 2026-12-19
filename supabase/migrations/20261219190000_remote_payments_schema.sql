-- Baseline: public.payments exactly as it exists on project lvhpjfgmqlehdqcqvbft
-- (read from the live catalog on 2026-12-19; the table was created outside migrations).
--
-- This migration already matches production. Before the first `supabase db push`,
-- record it as applied so it is not run against the existing table:
--   npx.cmd supabase migration repair --status applied 20261219190000

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $function$
begin
  new.updated_at = now();
  return new;
end;
$function$;

create table public.payments (
  id                  uuid        not null default gen_random_uuid(),
  user_id             uuid        not null,
  reference           text        not null,
  phone               text        not null,
  amount              integer     not null,
  status              text        not null default 'pending'::text,
  checkout_request_id text,
  merchant_request_id text,
  mpesa_receipt       text,
  failure_reason      text,
  event_id            text,
  tier_id             text,
  quantity            integer              default 1,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),

  constraint payments_pkey primary key (id),
  constraint payments_reference_key unique (reference),
  constraint payments_amount_check check (amount > 0),
  constraint payments_status_check
    check (status = any (array['pending'::text, 'paid'::text, 'failed'::text, 'cancelled'::text])),
  constraint payments_user_id_fkey
    foreign key (user_id) references auth.users (id) on delete cascade
);

create index payments_checkout_request_id_idx on public.payments using btree (checkout_request_id);
create index payments_user_id_idx on public.payments using btree (user_id);

create trigger payments_updated_at
  before update on public.payments
  for each row execute function public.set_updated_at();

alter table public.payments enable row level security;

create policy "users read own payments"
  on public.payments
  as permissive
  for select
  to public
  using (auth.uid() = user_id);

-- Table privileges on production at the time of the pull (from the project's
-- default ACL; nothing beyond this was granted):
--   anon, authenticated, service_role: TRUNCATE, REFERENCES, TRIGGER, MAINTAIN only
-- i.e. no SELECT / INSERT / UPDATE for any API role. See the next migration.
--
-- Not in the supabase_realtime publication; replica identity is DEFAULT.
