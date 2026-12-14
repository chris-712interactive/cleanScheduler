import { describe, expect, it } from 'vitest';
import {
  filterVisitsBySavedCrew,
  parseSavedCrewColor,
  parseSavedCrewName,
  savedCrewColorIsKnown,
  snapshotCrewAssignees,
  visitMatchesSavedCrew,
} from '@/lib/crews/savedCrews';

describe('saved crew snapshot', () => {
  it('copies active members and drops inactive or duplicate ids', () => {
    const source = [
      { userId: 'maria', isActive: true },
      { userId: 'jo', isActive: false },
      { userId: 'maria', isActive: true },
      { userId: '  ', isActive: true },
      { userId: 'ana', isActive: true },
    ];
    const snapshot = snapshotCrewAssignees(source);
    source[0] = { userId: 'changed', isActive: true };
    expect(snapshot).toEqual(['maria', 'ana']);
  });

  it('matches a visit when any assignee is on the crew', () => {
    expect(visitMatchesSavedCrew(['sam'], ['nora', 'sam'])).toBe(true);
    expect(visitMatchesSavedCrew(['lane'], ['nora', 'sam'])).toBe(false);
    expect(visitMatchesSavedCrew(['sam'], [])).toBe(false);
  });

  it('leaves the list unchanged when no crew is selected', () => {
    const visits = [{ id: 'a', assigneeUserIds: ['sam'] }];
    expect(filterVisitsBySavedCrew(visits, null)).toEqual(visits);
    expect(filterVisitsBySavedCrew(visits, ['nora'])).toEqual([]);
  });
});

describe('saved crew fields', () => {
  it('trims the name and rejects a blank or oversized name', () => {
    expect(parseSavedCrewName('  Team   A  ')).toBe('Team A');
    expect(parseSavedCrewName('   ')).toBeNull();
    expect(parseSavedCrewName('x'.repeat(81))).toBeNull();
  });

  it('accepts the palette and treats none as no color', () => {
    expect(parseSavedCrewColor('Teal')).toBe('teal');
    expect(parseSavedCrewColor('none')).toBeNull();
    expect(parseSavedCrewColor('#006d77')).toBeNull();
    expect(savedCrewColorIsKnown('none')).toBe(true);
    expect(savedCrewColorIsKnown('purple')).toBe(false);
  });
});
