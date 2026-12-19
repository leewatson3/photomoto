-- Gate check-in. A ticket QR is PHOTOMOTO:<reference>:<event id>:<tier id>,
-- one per payment; a payment of quantity N admits N people. Each scan admits
-- one person, until all N are in.
--
-- The count lives on payments (no new table). Only the event's organizer can
-- check tickets in, through check_in_ticket(), which runs as the owner so the
-- organizer never reads buyers' payment rows (phone numbers stay private).

alter table public.payments
  add column checked_in_count   integer not null default 0,
  add column last_checked_in_at timestamptz,
  add constraint payments_checked_in_count_check
    check (checked_in_count >= 0 and checked_in_count <= coalesce(quantity, 1));

-- Returns a jsonb result:
--   { result: 'admitted', admitted, quantity, tier_name }
--   { result: 'already_used', quantity, last_checked_in_at, tier_name }
--   { result: 'not_paid', status }      payment pending, failed or cancelled
--   { result: 'wrong_event' }           a real ticket, for another event
--   { result: 'not_found' }             no such ticket (or tier does not match)
--   { result: 'not_organizer' }         caller does not own this event
create or replace function public.check_in_ticket(
  p_event_id  uuid,
  p_reference text,
  p_tier_id   uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_payment public.payments%rowtype;
  v_quantity integer;
  v_tier_name text;
begin
  if v_uid is null or not exists (
    select 1 from public.events e where e.id = p_event_id and e.organizer_id = v_uid
  ) then
    return jsonb_build_object('result', 'not_organizer');
  end if;

  -- Lock the row so two gates scanning the same code cannot both admit.
  select * into v_payment
  from public.payments p
  where p.reference = p_reference
  for update;

  if not found or v_payment.tier_id is distinct from p_tier_id::text then
    return jsonb_build_object('result', 'not_found');
  end if;

  if v_payment.event_id is distinct from p_event_id::text then
    return jsonb_build_object('result', 'wrong_event');
  end if;

  if v_payment.status <> 'paid' then
    return jsonb_build_object('result', 'not_paid', 'status', v_payment.status);
  end if;

  v_quantity := coalesce(v_payment.quantity, 1);
  select t.name into v_tier_name from public.ticket_tiers t where t.id = p_tier_id;

  if v_payment.checked_in_count >= v_quantity then
    return jsonb_build_object(
      'result', 'already_used',
      'quantity', v_quantity,
      'last_checked_in_at', v_payment.last_checked_in_at,
      'tier_name', v_tier_name
    );
  end if;

  update public.payments
  set checked_in_count = checked_in_count + 1,
      last_checked_in_at = now()
  where id = v_payment.id;

  return jsonb_build_object(
    'result', 'admitted',
    'admitted', v_payment.checked_in_count + 1,
    'quantity', v_quantity,
    'tier_name', v_tier_name
  );
end;
$$;

revoke all on function public.check_in_ticket(uuid, text, uuid) from public, anon;
grant execute on function public.check_in_ticket(uuid, text, uuid) to authenticated;

-- Totals for the gate screen header: tickets sold and people checked in.
create or replace function public.event_check_in_summary(p_event_id uuid)
returns table (sold integer, checked_in integer)
language sql
stable
security definer
set search_path = ''
as $$
  select
    coalesce(sum(coalesce(p.quantity, 1)), 0)::integer,
    coalesce(sum(p.checked_in_count), 0)::integer
  from public.payments p
  where p.event_id = p_event_id::text
    and p.status = 'paid'
    and exists (
      select 1 from public.events e
      where e.id = p_event_id and e.organizer_id = (select auth.uid())
    )
$$;

revoke all on function public.event_check_in_summary(uuid) from public, anon;
grant execute on function public.event_check_in_summary(uuid) to authenticated;
