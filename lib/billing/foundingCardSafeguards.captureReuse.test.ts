import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/billing/foundingOffer', () => ({
  loadFoundingOffer: async () => ({
    schemaMissing: false,
    offer: { first_paid_at: null, free_ends_at: '2027-02-01T00:00:00.000Z' },
  }),
}));

import { guardFoundingCardPayment } from '@/lib/billing/foundingCardSafeguards';

type ReservationRow = {
  attempt_key: string;
  tenant_id: string;
  kind: 'reservation';
  status: 'open' | 'succeeded' | 'released';
  ip_hash: string | null;
  office_started: boolean;
  invoice_id: string | null;
};

const HOLD_KEY = 'booking_hold-booking-1-10000';
const CAPTURE_KEY = 'booking_capture-booking-1-10000';
const EXTRA_KEY = 'booking_capture-booking-1-3000';
const DEPOSIT_KEY = 'booking-checkout-booking-1-5000';

function foundingAdmin(
  seed: ReservationRow[] = [],
  options: { lookupError?: boolean; releaseError?: boolean } = {},
) {
  const rows = new Map(seed.map((row) => [row.attempt_key, { ...row }]));
  const released: string[] = [];

  function countedKeys() {
    return [...rows.values()]
      .filter((row) => row.status === 'open' || row.status === 'succeeded')
      .map((row) => row.attempt_key)
      .sort();
  }

  const admin = {
    rows,
    released,
    countedKeys,
    from(table: string) {
      const filters: Record<string, unknown> = {};
      const inFilters: Record<string, unknown[]> = {};
      const api = {
        select() {
          return api;
        },
        eq(column: string, value: unknown) {
          filters[column] = value;
          return api;
        },
        in(column: string, values: unknown[]) {
          inFilters[column] = values;
          return api;
        },
        order() {
          return api;
        },
        limit() {
          return api;
        },
        maybeSingle: async () => {
          if (table === 'founding_card_controls') {
            return {
              data: { state: 'enabled', verified_at: '2027-01-02T00:00:00.000Z' },
              error: null,
            };
          }
          if (options.lookupError && table === 'founding_card_events') {
            return { data: null, error: { message: 'lookup failed' } };
          }
          const key = filters.attempt_key ? String(filters.attempt_key) : null;
          const row = key ? rows.get(key) : undefined;
          if (!row) return { data: null, error: null };
          if (filters.tenant_id && row.tenant_id !== filters.tenant_id) {
            return { data: null, error: null };
          }
          if (inFilters.kind && !inFilters.kind.includes(row.kind)) {
            return { data: null, error: null };
          }
          return { data: row, error: null };
        },
      };
      return api;
    },
    rpc: async (name: string, args: Record<string, unknown>) => {
      if (name === 'release_founding_card_reservation') {
        if (options.releaseError) {
          return { data: null, error: { message: 'release failed' } };
        }
        const key = String(args.p_attempt_key);
        const row = rows.get(key);
        if (row && row.tenant_id === args.p_tenant && row.status === 'open') {
          row.status = 'released';
          released.push(key);
        }
        return { data: { ok: true }, error: null };
      }
      if (name !== 'reserve_founding_card_payment') {
        return { data: { ok: true }, error: null };
      }
      const attemptKey = String(args.p_attempt_key);
      const reuseKey = args.p_reuse_key ? String(args.p_reuse_key) : null;
      const existing = rows.get(attemptKey);
      if (existing) {
        if (existing.status === 'open' || existing.status === 'succeeded') {
          return { data: { ok: true, reused: true }, error: null };
        }
        return { data: { ok: false, error: 'released' }, error: null };
      }
      if (reuseKey) {
        const reused = rows.get(reuseKey);
        if (reused && (reused.status === 'open' || reused.status === 'succeeded')) {
          return { data: { ok: true, reused: true }, error: null };
        }
      }
      rows.set(attemptKey, {
        attempt_key: attemptKey,
        tenant_id: String(args.p_tenant),
        kind: 'reservation',
        status: 'open',
        ip_hash: null,
        office_started: Boolean(args.p_office_started),
        invoice_id: null,
      });
      return { data: { ok: true, reused: false }, error: null };
    },
  };

  return admin;
}

function reservation(
  attemptKey: string,
  status: ReservationRow['status'] = 'open',
): ReservationRow {
  return {
    attempt_key: attemptKey,
    tenant_id: 'tenant-1',
    kind: 'reservation',
    status,
    ip_hash: null,
    office_started: true,
    invoice_id: null,
  };
}

async function captureHold(
  admin: ReturnType<typeof foundingAdmin>,
  extras: { collapseHoldDuplicate?: boolean; attemptKey?: string; amountCents?: number } = {},
) {
  return guardFoundingCardPayment(admin as never, {
    tenantId: 'tenant-1',
    amountCents: extras.amountCents ?? 10000,
    officeStarted: true,
    kind: 'booking_capture',
    attemptKey: extras.attemptKey ?? CAPTURE_KEY,
    reuseKey: HOLD_KEY,
    collapseHoldDuplicate: extras.collapseHoldDuplicate ?? true,
    audience: 'office',
  });
}

describe('founding capture reservation reuse', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('reuses a hold-only reservation and tags the hold key', async () => {
    const admin = foundingAdmin([reservation(HOLD_KEY)]);
    const result = await captureHold(admin);
    expect(result).toEqual({
      ok: true,
      founding: true,
      freeMonth: true,
      reservationKey: HOLD_KEY,
    });
    expect(admin.rows.has(CAPTURE_KEY)).toBe(false);
    expect(admin.countedKeys()).toEqual([HOLD_KEY]);
  });

  it('reuses a capture-only reservation and tags the capture key', async () => {
    const admin = foundingAdmin([reservation(CAPTURE_KEY)]);
    const result = await captureHold(admin);
    expect(result).toEqual({
      ok: true,
      founding: true,
      freeMonth: true,
      reservationKey: CAPTURE_KEY,
    });
    expect(admin.countedKeys()).toEqual([CAPTURE_KEY]);
  });

  it('keeps one counted row when the hold was created first', async () => {
    const admin = foundingAdmin([reservation(HOLD_KEY), reservation(CAPTURE_KEY)]);
    const result = await captureHold(admin);
    expect(result).toMatchObject({ ok: true, reservationKey: CAPTURE_KEY });
    expect(admin.rows.get(HOLD_KEY)?.status).toBe('released');
    expect(admin.rows.get(CAPTURE_KEY)?.status).toBe('open');
    expect(admin.countedKeys()).toEqual([CAPTURE_KEY]);
    expect(admin.released).toEqual([HOLD_KEY]);
  });

  it('keeps one counted row when the capture was created first', async () => {
    const admin = foundingAdmin([reservation(CAPTURE_KEY), reservation(HOLD_KEY)]);
    const result = await captureHold(admin);
    expect(result).toMatchObject({ ok: true, reservationKey: CAPTURE_KEY });
    expect(admin.rows.get(HOLD_KEY)?.status).toBe('released');
    expect(admin.countedKeys()).toEqual([CAPTURE_KEY]);
  });

  it('retries the same capture without inserting another row', async () => {
    const admin = foundingAdmin([reservation(HOLD_KEY)]);
    const first = await captureHold(admin);
    const second = await captureHold(admin);
    expect(first).toMatchObject({ ok: true, reservationKey: HOLD_KEY });
    expect(second).toMatchObject({ ok: true, reservationKey: HOLD_KEY });
    expect(admin.rows.size).toBe(1);
    expect(admin.countedKeys()).toEqual([HOLD_KEY]);
  });

  it('retries a capture-only reservation without inserting another row', async () => {
    const admin = foundingAdmin();
    const first = await guardFoundingCardPayment(admin as never, {
      tenantId: 'tenant-1',
      amountCents: 10000,
      officeStarted: true,
      kind: 'booking_capture',
      attemptKey: CAPTURE_KEY,
      audience: 'office',
    });
    const second = await guardFoundingCardPayment(admin as never, {
      tenantId: 'tenant-1',
      amountCents: 10000,
      officeStarted: true,
      kind: 'booking_capture',
      attemptKey: CAPTURE_KEY,
      audience: 'office',
    });
    expect(first).toMatchObject({ ok: true, reservationKey: CAPTURE_KEY });
    expect(second).toMatchObject({ ok: true, reservationKey: CAPTURE_KEY });
    expect(admin.rows.size).toBe(1);
    expect(admin.countedKeys()).toEqual([CAPTURE_KEY]);
  });

  it('does not release a succeeded hold when a duplicate capture row exists', async () => {
    const admin = foundingAdmin([reservation(HOLD_KEY, 'succeeded'), reservation(CAPTURE_KEY)]);
    const result = await captureHold(admin);
    expect(result).toMatchObject({ ok: true, reservationKey: HOLD_KEY });
    expect(admin.rows.get(HOLD_KEY)?.status).toBe('succeeded');
    expect(admin.rows.get(CAPTURE_KEY)?.status).toBe('released');
    expect(admin.countedKeys()).toEqual([HOLD_KEY]);
  });

  it('does not release a separate paid deposit', async () => {
    const admin = foundingAdmin([reservation(DEPOSIT_KEY, 'succeeded'), reservation(EXTRA_KEY)]);
    const result = await guardFoundingCardPayment(admin as never, {
      tenantId: 'tenant-1',
      amountCents: 3000,
      officeStarted: true,
      kind: 'booking_capture',
      attemptKey: EXTRA_KEY,
      reuseKey: DEPOSIT_KEY,
      collapseHoldDuplicate: false,
      audience: 'office',
    });
    expect(result).toMatchObject({ ok: true, reservationKey: EXTRA_KEY });
    expect(admin.rows.get(DEPOSIT_KEY)?.status).toBe('succeeded');
    expect(admin.rows.get(EXTRA_KEY)?.status).toBe('open');
    expect(admin.released).toEqual([]);
  });

  it('does not release the charged hold on a captured_extra_due retry', async () => {
    const admin = foundingAdmin([reservation(HOLD_KEY, 'succeeded'), reservation(EXTRA_KEY)]);
    const result = await guardFoundingCardPayment(admin as never, {
      tenantId: 'tenant-1',
      amountCents: 3000,
      officeStarted: true,
      kind: 'booking_capture',
      attemptKey: EXTRA_KEY,
      reuseKey: HOLD_KEY,
      collapseHoldDuplicate: false,
      audience: 'office',
    });
    expect(result).toMatchObject({ ok: true, reservationKey: EXTRA_KEY });
    expect(admin.rows.get(HOLD_KEY)?.status).toBe('succeeded');
    expect(admin.rows.get(EXTRA_KEY)?.status).toBe('open');
    expect(admin.countedKeys()).toEqual([EXTRA_KEY, HOLD_KEY].sort());
    expect(admin.released).toEqual([]);
  });

  it('retries after both rows exist without inserting another row', async () => {
    const admin = foundingAdmin([reservation(HOLD_KEY), reservation(CAPTURE_KEY)]);
    const first = await captureHold(admin);
    const second = await captureHold(admin);
    expect(first).toMatchObject({ ok: true, reservationKey: CAPTURE_KEY });
    expect(second).toMatchObject({ ok: true, reservationKey: CAPTURE_KEY });
    expect(admin.rows.size).toBe(2);
    expect(admin.rows.get(HOLD_KEY)?.status).toBe('released');
    expect(admin.countedKeys()).toEqual([CAPTURE_KEY]);
  });

  it('falls back to the capture key when reservation lookup fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const admin = foundingAdmin([reservation(HOLD_KEY), reservation(CAPTURE_KEY)], {
      lookupError: true,
    });
    const result = await captureHold(admin);
    expect(result).toMatchObject({ ok: true, reservationKey: CAPTURE_KEY });
    expect(admin.rows.get(HOLD_KEY)?.status).toBe('open');
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});
