-- Office approve/decline claim for a pending instant booking.
-- Apply by hand after 0136. Does not call Stripe. Safe to run again.
-- Existing rows stay unclaimed (both columns null).

alter table public.tenant_instant_bookings
  add column if not exists review_claimed_at timestamptz,
  add column if not exists review_claimed_by text;

alter table public.tenant_instant_bookings
  drop constraint if exists tenant_instant_bookings_review_claim_pair,
  drop constraint if exists tenant_instant_bookings_review_claimed_by_check;

alter table public.tenant_instant_bookings
  add constraint tenant_instant_bookings_review_claimed_by_check
    check (review_claimed_by is null or review_claimed_by in ('approve', 'decline')),
  add constraint tenant_instant_bookings_review_claim_pair
    check (
      (review_claimed_at is null and review_claimed_by is null)
      or (review_claimed_at is not null and review_claimed_by is not null)
    );

comment on column public.tenant_instant_bookings.review_claimed_at is
  'Set with the database clock while Approve or Decline owns the pending booking. Null means unclaimed. A claim older than 10 minutes can be taken over.';

comment on column public.tenant_instant_bookings.review_claimed_by is
  'approve or decline. Paired with review_claimed_at. Not a user id.';

-- One conditional update. now() is the database clock, not the application clock.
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
  if p_actor is null or p_actor not in ('approve', 'decline') then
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
