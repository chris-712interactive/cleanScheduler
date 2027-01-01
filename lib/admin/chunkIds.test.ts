import { describe, expect, it } from 'vitest';
import { chunkIds, isUuidParam, parseUuidParam } from '@/lib/admin/chunkIds';

describe('chunkIds', () => {
  it('dedupes and chunks ids', () => {
    expect(chunkIds(['a', 'b', 'a', 'c'], 2)).toEqual([['a', 'b'], ['c']]);
  });

  it('returns an empty list for no ids', () => {
    expect(chunkIds([])).toEqual([]);
  });
});

describe('parseUuidParam', () => {
  it('accepts a UUID and rejects other filter text', () => {
    expect(parseUuidParam('AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE')).toBe(
      'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    );
    expect(parseUuidParam('not-a-uuid')).toBeNull();
    expect(isUuidParam('')).toBe(false);
  });
});
