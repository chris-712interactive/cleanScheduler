import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('ScheduleHeaderActions', () => {
  it('gates New appointment, Fill schedule, Recurring visits, and Schedule consultation on schedule.manage', () => {
    const source = readFileSync(
      join(process.cwd(), 'app/tenant/schedule/ScheduleHeaderActions.tsx'),
      'utf8',
    );
    expect(source).toContain('canManageSchedule');
    expect(source).toContain('New appointment');
    expect(source).toContain('Fill schedule');
    expect(source).toContain("item.href !== '/schedule/recurring'");
    expect(source).toContain("item.href !== '/schedule/import'");
    expect(source).toContain('Import schedule');
    expect(source).toContain("item.href !== '/schedule/new?purpose=consultation'");
    expect(source).toContain('Schedule consultation');
  });
});
