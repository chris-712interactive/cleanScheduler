import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const sql = readFileSync(
  join(process.cwd(), 'supabase/migrations/0187_founding_offers.sql'),
  'utf8',
);

describe('0187_founding_offers.sql', () => {
  it('creates a service-role founding table, cap lock, and launch-program exclusion', () => {
    expect(sql).toContain('create table public.founding_offers');
    expect(sql).toContain('pg_advisory_xact_lock(87187001)');
    expect(sql).toContain('slot_count >= 5');
    expect(sql).toContain('launch_program_awards');
    expect(sql).toContain('founding_offer_blocks_launch_award');
    expect(sql).toContain('enable row level security');
    expect(sql).toContain('force row level security');
    expect(sql).toContain('set search_path = public');
    expect(sql).toContain(
      'grant execute on function public.mark_founding_offer(uuid, uuid) to service_role',
    );
    expect(sql).toContain('Do not apply it from an agent');
    expect(sql).toContain('already_paid');
    expect(sql).toContain('checkout_pending');
    expect(sql).toContain("interval '24 hours'");
    expect(sql).toContain('founding_offer_email_deliveries');
    expect(sql).toContain('release_founding_checkout');
    expect(sql).toContain('release_founding_yes');
    expect(sql).toContain('first_paid_at');
    expect(sql).toContain('continue_subscription_id');
    expect(sql).not.toContain(
      'grant execute on function public.mark_founding_offer(uuid, uuid) to authenticated',
    );
  });
});
