-- Let office capture claim the same pending booking Decline uses, and
-- remember a deposit refund that is still processing.
-- Apply by hand after 0140. Safe to run again.
-- Do not apply this file from an agent.

alter table public.tenant_instant_bookings
  add column if not exists deposit_refund_pending_at timestamptz;

comment on column public.tenant_instant_bookings.deposit_refund_pending_at is
  'Set when a decline refund is still processing at Stripe. Cleared when that refund succeeds or fails. Null means no refund is waiting on Stripe.';

alter table public.tenant_instant_bookings
  drop constraint if exists tenant_instant_bookings_review_claimed_by_check;

alter table public.tenant_instant_bookings
  add constraint tenant_instant_bookings_review_claimed_by_check
    check (
      review_claimed_by is null
      or review_claimed_by in ('approve', 'decline', 'capture')
    );

comment on column public.tenant_instant_bookings.review_claimed_by is
  'approve, decline, or capture. Paired with review_claimed_at. Not a user id.';

create or replace function public.claim_instant_booking_review(
  p_booking_id uuid,
  p_tenant_id uuid,
  p_actor text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  b public.tenant_instant_bookings%rowtype;
begin
  if p_actor is null or p_actor not in ('approve', 'decline', 'capture') then
    raise exception 'invalid_actor';
  end if;

  update public.tenant_instant_bookings
  set review_claimed_at = now(),
      review_claimed_by = p_actor
  where id = p_booking_id
    and tenant_id = p_tenant_id
    and review_status = 'pending_approval'
    and status = 'hold'
    and (
      review_claimed_at is null
      or review_claimed_at < now() - interval '10 minutes'
    )
  returning * into b;

  if found then
    return jsonb_build_object(
      'claimed', true,
      'reason', 'claimed',
      'review_claimed_at', b.review_claimed_at,
      'review_claimed_by', b.review_claimed_by
    );
  end if;

  select * into b
  from public.tenant_instant_bookings
  where id = p_booking_id and tenant_id = p_tenant_id;

  if not found then
    return jsonb_build_object('claimed', false, 'reason', 'missing');
  end if;

  if b.review_status = 'pending_approval'
     and b.review_claimed_at is not null
     and b.review_claimed_at >= now() - interval '10 minutes' then
    return jsonb_build_object(
      'claimed', false,
      'reason', 'in_progress',
      'review_claimed_at', b.review_claimed_at,
      'review_claimed_by', b.review_claimed_by
    );
  end if;

  return jsonb_build_object('claimed', false, 'reason', 'not_pending');
end;
$$;

revoke all on function public.claim_instant_booking_review(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.claim_instant_booking_review(uuid, uuid, text) to service_role;
