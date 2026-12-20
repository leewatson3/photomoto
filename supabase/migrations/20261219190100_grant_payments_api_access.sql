-- public.payments was created without Data API grants, so:
--   * mpesa-stk (service_role) cannot INSERT the pending row -> returns server_error
--   * mpesa-callback (service_role) cannot SELECT/UPDATE it
--   * the app (authenticated) cannot read its own payment, despite the RLS policy
--
-- Least privilege: only the Edge Functions write; users can only read, and RLS
-- ("users read own payments") limits them to their own rows. anon gets nothing.

grant select, insert, update on table public.payments to service_role;
grant select on table public.payments to authenticated;
