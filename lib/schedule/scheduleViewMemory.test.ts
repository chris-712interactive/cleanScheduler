import { describe, expect, it } from 'vitest';
import {
  readScheduleScroll,
  sanitizeScheduleReturn,
  writeScheduleScroll,
} from '@/lib/schedule/scheduleViewMemory';

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
}

describe('schedule view memory', () => {
  it('keeps the calendar query and drops anything else', () => {
    expect(
      sanitizeScheduleReturn(
        '/schedule?date=2026-12-04&view=week&employee=me&location=11111111-1111-4111-8111-111111111111&tab=schedule&next=https://evil.test',
      ),
    ).toBe(
      '/schedule?date=2026-12-04&view=week&employee=me&location=11111111-1111-4111-8111-111111111111&tab=schedule',
    );
    expect(sanitizeScheduleReturn('//schedule')).toBeNull();
    expect(sanitizeScheduleReturn('/customers')).toBeNull();
  });

  it('restores scroll only for the same schedule address', () => {
    const storage = memoryStorage();
    writeScheduleScroll(storage, '/schedule?date=2026-12-04&view=day', 240);
    expect(readScheduleScroll(storage, '/schedule?date=2026-12-04&view=day')).toBe(240);
    expect(readScheduleScroll(storage, '/schedule?date=2026-12-05&view=day')).toBeNull();
  });
});
