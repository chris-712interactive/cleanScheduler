import { describe, expect, it } from 'vitest';
import { groupTimeOffByPerson, groupTimeOffByStatus } from '@/lib/schedule/groupTimeOff';

describe('groupTimeOff', () => {
  it('groups requests by person name', () => {
    const groups = groupTimeOffByPerson([
      { userId: '2', personName: 'Blair', id: 'b' },
      { userId: '1', personName: 'Alex', id: 'a1' },
      { userId: '1', personName: 'Alex', id: 'a2' },
    ]);
    expect(groups.map((group) => group.personName)).toEqual(['Alex', 'Blair']);
    expect(groups[0]?.rows).toHaveLength(2);
  });

  it('groups a personal list by status with pending first', () => {
    const groups = groupTimeOffByStatus([
      { status: 'approved', id: 'a' },
      { status: 'pending', id: 'p' },
    ]);
    expect(groups.map((group) => group.status)).toEqual(['pending', 'approved']);
  });
});
