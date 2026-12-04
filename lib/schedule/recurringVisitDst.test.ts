import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseTenantDatetimeLocalToIso } from '@/lib/datetime/parseTenantDatetimeLocal';
import { recurringOccurrencesToInsert } from '@/lib/schedule/recurringOccurrencePlan';
import { seriesOccurrenceStarts, zonedCivil } from '@/lib/schedule/recurringSeriesSplit';

const NY = 'America/New_York';
const PHOENIX = 'America/Phoenix';

function at(local: string, timeZone: string): string {
  const iso = parseTenantDatetimeLocalToIso(local, timeZone);
  if (!iso) throw new Error(`bad local time ${local} in ${timeZone}`);
  return iso;
}

function expand(params: {
  rrule: string;
  anchorLocal: string;
  timeZone: string;
  from: string;
  until: string;
}): string[] {
  return seriesOccurrenceStarts({
    rruleDefinition: params.rrule,
    anchorStartsAt: at(params.anchorLocal, params.timeZone),
    from: new Date(params.from),
    until: new Date(params.until),
    timeZone: params.timeZone,
  });
}

function clock(iso: string, timeZone: string): string {
  const civil = zonedCivil(iso, timeZone);
  if (!civil) throw new Error(`bad instant ${iso}`);
  const month = String(civil.month).padStart(2, '0');
  const day = String(civil.day).padStart(2, '0');
  const hour = String(civil.hour).padStart(2, '0');
  const minute = String(civil.minute).padStart(2, '0');
  return `${civil.year}-${month}-${day}T${hour}:${minute}`;
}

describe('seriesOccurrenceStarts wall clock across US DST 2027', () => {
  it.each([
    {
      label: 'weekly',
      rrule: 'FREQ=WEEKLY;BYDAY=MO;INTERVAL=1',
      anchor: '2027-03-01T09:00',
      springUntil: '2027-03-23T00:00:00.000Z',
      spring: ['2027-03-01T09:00', '2027-03-08T09:00', '2027-03-15T09:00', '2027-03-22T09:00'],
      fallAnchor: '2027-10-25T09:00',
      fallUntil: '2027-11-16T00:00:00.000Z',
      fall: ['2027-10-25T09:00', '2027-11-01T09:00', '2027-11-08T09:00', '2027-11-15T09:00'],
    },
    {
      label: 'biweekly',
      rrule: 'FREQ=WEEKLY;BYDAY=MO;INTERVAL=2',
      anchor: '2027-03-01T09:00',
      springUntil: '2027-04-01T00:00:00.000Z',
      spring: ['2027-03-01T09:00', '2027-03-15T09:00', '2027-03-29T09:00'],
      fallAnchor: '2027-10-25T09:00',
      fallUntil: '2027-11-23T00:00:00.000Z',
      fall: ['2027-10-25T09:00', '2027-11-08T09:00', '2027-11-22T09:00'],
    },
    {
      label: 'monthly',
      rrule: 'FREQ=MONTHLY;BYMONTHDAY=1;INTERVAL=1',
      anchor: '2027-03-01T09:00',
      springUntil: '2027-04-15T00:00:00.000Z',
      spring: ['2027-03-01T09:00', '2027-04-01T09:00'],
      fallAnchor: '2027-10-01T09:00',
      fallUntil: '2027-12-15T00:00:00.000Z',
      fall: ['2027-10-01T09:00', '2027-11-01T09:00', '2027-12-01T09:00'],
    },
  ])('$label stays at 9:00 AM in America/New_York', (sample) => {
    const spring = expand({
      rrule: sample.rrule,
      anchorLocal: sample.anchor,
      timeZone: NY,
      from: '2027-02-01T00:00:00.000Z',
      until: sample.springUntil,
    });
    expect(spring.map((iso) => clock(iso, NY))).toEqual(sample.spring);
    expect(spring).toContain(at(sample.spring[0]!, NY));
    expect(spring).toContain(at(sample.spring.at(-1)!, NY));

    const fall = expand({
      rrule: sample.rrule,
      anchorLocal: sample.fallAnchor,
      timeZone: NY,
      from: '2027-09-01T00:00:00.000Z',
      until: sample.fallUntil,
    });
    expect(fall.map((iso) => clock(iso, NY))).toEqual(sample.fall);
    expect(fall).toContain(at(sample.fall[0]!, NY));
    expect(fall).toContain(at(sample.fall.at(-1)!, NY));
  });

  it('keeps a monthly day-31 visit at 9:00 AM after the spring-forward clamp', () => {
    const starts = expand({
      rrule: 'FREQ=MONTHLY;BYMONTHDAY=31;INTERVAL=1',
      anchorLocal: '2027-01-31T09:00',
      timeZone: NY,
      from: '2027-01-01T00:00:00.000Z',
      until: '2027-04-15T00:00:00.000Z',
    });
    expect(starts.map((iso) => clock(iso, NY))).toEqual([
      '2027-01-31T09:00',
      '2027-02-28T09:00',
      '2027-03-31T09:00',
    ]);
  });

  it('moves the missing spring-forward hour forward by the gap', () => {
    const starts = expand({
      rrule: 'FREQ=WEEKLY;BYDAY=SU;INTERVAL=1',
      anchorLocal: '2027-03-07T02:30',
      timeZone: NY,
      from: '2027-03-01T00:00:00.000Z',
      until: '2027-03-22T00:00:00.000Z',
    });
    expect(starts.map((iso) => clock(iso, NY))).toEqual([
      '2027-03-07T02:30',
      '2027-03-14T03:30',
      '2027-03-21T02:30',
    ]);
    expect(starts[1]).toBe(at('2027-03-14T03:30', NY));
  });

  it('uses the earlier instant when the fall-back hour repeats', () => {
    const starts = expand({
      rrule: 'FREQ=WEEKLY;BYDAY=SU;INTERVAL=1',
      anchorLocal: '2027-10-31T01:30',
      timeZone: NY,
      from: '2027-10-01T00:00:00.000Z',
      until: '2027-11-15T00:00:00.000Z',
    });
    expect(starts.map((iso) => clock(iso, NY))).toEqual([
      '2027-10-31T01:30',
      '2027-11-07T01:30',
      '2027-11-14T01:30',
    ]);
    expect(starts[1]).toBe('2027-11-07T05:30:00.000Z');
    expect(zonedCivil('2027-11-07T05:30:00.000Z', NY)).toMatchObject({ hour: 1, minute: 30 });
    expect(zonedCivil('2027-11-07T06:30:00.000Z', NY)).toMatchObject({ hour: 1, minute: 30 });
    expect(starts[0]).toBe(at('2027-10-31T01:30', NY));
    expect(starts[2]).toBe(at('2027-11-14T01:30', NY));
  });

  it('keeps 9:00 AM in a zone that does not observe DST', () => {
    const starts = expand({
      rrule: 'FREQ=WEEKLY;BYDAY=MO;INTERVAL=1',
      anchorLocal: '2027-03-01T09:00',
      timeZone: PHOENIX,
      from: '2027-02-01T00:00:00.000Z',
      until: '2027-11-20T00:00:00.000Z',
    });
    const labels = starts.map((iso) => clock(iso, PHOENIX));
    expect(labels).toContain('2027-03-01T09:00');
    expect(labels).toContain('2027-03-15T09:00');
    expect(labels).toContain('2027-11-08T09:00');
    expect(labels.every((label) => label.endsWith('T09:00'))).toBe(true);
    expect(starts.every((iso) => iso.endsWith('T16:00:00.000Z'))).toBe(true);
  });
});

describe('recurring visit materializer', () => {
  const weekly = 'FREQ=WEEKLY;BYDAY=MO;INTERVAL=1';

  function legacyAndWall(anchorLocal: string, from: string, until: string) {
    const anchorStartsAt = at(anchorLocal, NY);
    const range = { from: new Date(from), until: new Date(until) };
    const legacy = seriesOccurrenceStarts({
      rruleDefinition: weekly,
      anchorStartsAt,
      ...range,
    });
    const wall = seriesOccurrenceStarts({
      rruleDefinition: weekly,
      anchorStartsAt,
      ...range,
      timeZone: NY,
    });
    return { anchorStartsAt, ...range, legacy, wall };
  }

  it('does not insert a second visit when the old UTC grid already has that occurrence', () => {
    const winter = legacyAndWall(
      '2026-06-01T09:00',
      '2026-12-01T00:00:00.000Z',
      '2027-02-01T00:00:00.000Z',
    );
    const drifted = winter.legacy.filter((iso) => !winter.wall.includes(iso));
    expect(drifted.length).toBeGreaterThan(0);
    expect(drifted).toContain('2026-12-07T13:00:00.000Z');
    const winterPlan = recurringOccurrencesToInsert({
      rruleDefinition: weekly,
      anchorStartsAt: winter.anchorStartsAt,
      timeZone: NY,
      from: winter.from,
      until: winter.until,
      existingStartsAt: winter.legacy,
      skippedStartsAt: [],
    });
    expect(winterPlan.insertStartsAt).toEqual([]);

    const spring = legacyAndWall(
      '2027-03-01T09:00',
      '2027-03-01T00:00:00.000Z',
      '2027-04-01T00:00:00.000Z',
    );
    const springDrift = spring.legacy.filter((iso) => !spring.wall.includes(iso));
    expect(springDrift).toContain('2027-03-15T14:00:00.000Z');
    const springPlan = recurringOccurrencesToInsert({
      rruleDefinition: weekly,
      anchorStartsAt: spring.anchorStartsAt,
      timeZone: NY,
      from: spring.from,
      until: spring.until,
      existingStartsAt: spring.legacy,
      skippedStartsAt: [],
    });
    expect(springPlan.insertStartsAt).toEqual([]);
    expect(spring.wall).toContain(at('2027-03-15T09:00', NY));
  });

  it('keeps an old-grid skip from bringing that occurrence back', () => {
    const { anchorStartsAt, from, until, legacy, wall } = legacyAndWall(
      '2026-06-01T09:00',
      '2026-12-01T00:00:00.000Z',
      '2027-01-20T00:00:00.000Z',
    );
    const skippedLegacy = '2026-12-07T13:00:00.000Z';
    expect(legacy).toContain(skippedLegacy);
    const plan = recurringOccurrencesToInsert({
      rruleDefinition: weekly,
      anchorStartsAt,
      timeZone: NY,
      from,
      until,
      existingStartsAt: [],
      skippedStartsAt: [skippedLegacy],
    });
    expect(plan.insertStartsAt).not.toContain(at('2026-12-07T09:00', NY));
    expect(plan.insertStartsAt).not.toContain(skippedLegacy);
    expect(plan.insertStartsAt).toContain(at('2026-12-14T09:00', NY));
    expect(plan.insertStartsAt.every((iso) => wall.includes(iso) || iso.endsWith('Z'))).toBe(true);
    expect(zonedCivil(plan.insertStartsAt[0] ?? '', NY)?.hour).toBe(9);
  });

  it('inserts a fresh rule on the wall clock', () => {
    const { anchorStartsAt, from, until, legacy, wall } = legacyAndWall(
      '2026-06-01T09:00',
      '2026-12-01T00:00:00.000Z',
      '2027-01-20T00:00:00.000Z',
    );
    const plan = recurringOccurrencesToInsert({
      rruleDefinition: weekly,
      anchorStartsAt,
      timeZone: NY,
      from,
      until,
      existingStartsAt: [],
      skippedStartsAt: [],
    });
    expect(plan.insertStartsAt).toEqual(
      wall.filter((iso) => new Date(iso) >= from && new Date(iso) <= until),
    );
    expect(plan.insertStartsAt).toContain(at('2026-12-07T09:00', NY));
    expect(plan.insertStartsAt).not.toContain('2026-12-07T13:00:00.000Z');
    expect(legacy).toContain('2026-12-07T13:00:00.000Z');
    expect(plan.insertStartsAt.every((iso) => zonedCivil(iso, NY)?.hour === 9)).toBe(true);
  });

  it('loads saved visits and skips once per rule and does not rewrite them', () => {
    const source = readFileSync(
      join(process.cwd(), 'lib/schedule/recurringVisitMaterialize.ts'),
      'utf8',
    );
    expect(source).toContain('recurringOccurrencesToInsert');
    expect(source).toContain(".gte('starts_at'");
    expect(source).not.toContain('isRecurringOccurrenceSkipped');
    expect(source).not.toContain('.update(');
    expect(source).not.toContain('.upsert(');
  });
});
