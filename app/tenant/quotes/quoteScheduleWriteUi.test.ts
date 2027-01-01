import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

function read(relativePath: string): string {
  return readFileSync(join(process.cwd(), relativePath), 'utf8');
}

describe('quote and schedule write UI gates', () => {
  it('hides Quotes Schedule consultation without schedule.manage', () => {
    const source = read('app/tenant/quotes/page.tsx');
    expect(source).toContain("hasPermission(permissions, 'schedule.manage')");
    expect(source).toContain('canManageSchedule ? (');
    expect(source).toContain('Schedule consultation');
  });

  it('hides quote-detail Schedule visit and consultation CTAs without schedule.manage', () => {
    const detail = read('app/tenant/quotes/[id]/page.tsx');
    expect(detail).toContain("hasPermission(permissions, 'schedule.manage')");
    expect(detail).toContain('canManageSchedule={canManageSchedule}');
    const officeActions = read('app/tenant/quotes/QuoteOfficeActions.tsx');
    expect(officeActions).toContain('canManageSchedule');
    expect(officeActions).toContain('Schedule this quote');

    const banner = read('app/tenant/customers/CustomerConsultationBanner.tsx');
    expect(banner).toContain('canManageSchedule = true');
    expect(banner).toContain('{canManageSchedule ? (');
    expect(banner).toContain('Schedule consultation');

    const prompt = read('app/tenant/quotes/QuoteConsultationPrompt.tsx');
    expect(prompt).toContain('canManageSchedule = true');
    expect(prompt).toContain('isOpenVisit || canManageSchedule');
  });
});
