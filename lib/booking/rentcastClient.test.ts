import { describe, expect, it, vi } from 'vitest';
import {
  fetchRentcastPropertyRecord,
  propertyRecordFromRentcastPayload,
  type RentcastFetch,
} from '@/lib/booking/rentcastClient';

describe('RentCast client', () => {
  it('reads bedrooms, bathrooms, and square footage from the first property', () => {
    expect(
      propertyRecordFromRentcastPayload([{ bedrooms: 3, bathrooms: 2.5, squareFootage: 1840 }]),
    ).toEqual({ bedrooms: 3, bathrooms: 2.5, sqft: 1840 });
  });

  it('returns null for an empty list', () => {
    expect(propertyRecordFromRentcastPayload([])).toBeNull();
  });

  it('does not call the network when the key is missing', async () => {
    const fetchImpl = vi.fn<RentcastFetch>();
    await expect(fetchRentcastPropertyRecord('1 Main St', '  ', fetchImpl)).resolves.toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('sends the key as a header and keeps it out of the URL', async () => {
    const fetchImpl = vi.fn<RentcastFetch>(async () => ({
      ok: true,
      status: 200,
      json: async () => [{ bedrooms: 4, bathrooms: 2, squareFootage: 2100 }],
    }));
    const record = await fetchRentcastPropertyRecord(
      '1 Main St, Austin, TX 78701',
      'test-key',
      fetchImpl,
    );
    expect(record).toEqual({ bedrooms: 4, bathrooms: 2, sqft: 2100 });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toContain('https://api.rentcast.io/v1/properties?address=');
    expect(url).not.toContain('test-key');
    expect(init.headers['X-Api-Key']).toBe('test-key');
  });

  it('returns null when RentCast fails', async () => {
    const fetchImpl = vi.fn<RentcastFetch>(async () => {
      throw new Error('network down');
    });
    await expect(
      fetchRentcastPropertyRecord('1 Main St', 'test-key', fetchImpl),
    ).resolves.toBeNull();
  });
});
