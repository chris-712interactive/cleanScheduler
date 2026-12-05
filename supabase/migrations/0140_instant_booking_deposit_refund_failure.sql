-- Remember a failed deposit refund from an office decline so the review
-- page can show it and the office can retry. A later successful refund
-- clears the timestamp. Apply by hand after 0139. Safe to run again.
-- Do not apply this file from an agent.

alter table public.tenant_instant_bookings
  add column if not exists deposit_refund_failed_at timestamptz;

comment on column public.tenant_instant_bookings.deposit_refund_failed_at is
  'Set when an office decline could not refund a captured deposit. Cleared when a later refund succeeds. Null means no failed refund is waiting to be retried.';
