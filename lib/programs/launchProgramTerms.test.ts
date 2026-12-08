import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/app/marketing/programs/new-business-launch/program.module.scss', () => ({
  default: new Proxy(
    {},
    {
      get: (_target, prop) => String(prop),
    },
  ),
}));

import NewBusinessLaunchTermsPage from '@/app/marketing/programs/new-business-launch/terms/page';
import { PLATFORM_TIER_ENTITLEMENTS } from '@/lib/billing/entitlements';
import {
  NEW_BUSINESS_LAUNCH_AWARD_MONTHS,
  NEW_BUSINESS_LAUNCH_PROGRAM_NAME,
  NEW_BUSINESS_LAUNCH_TERMS_UPDATED,
} from '@/lib/programs/newBusinessLaunch';

describe('launch program official rules', () => {
  it('states the skill-based rules, the UTC cycle, and the Starter list price', () => {
    const html = renderToStaticMarkup(createElement(NewBusinessLaunchTermsPage));
    const monthly = PLATFORM_TIER_ENTITLEMENTS.starter.monthlyPriceUsd;
    expect(html).toContain(`${NEW_BUSINESS_LAUNCH_PROGRAM_NAME} Official Rules`);
    expect(html).toContain('No purchase is necessary');
    expect(html).toContain('not a lottery');
    expect(html).toContain('Coordinated Universal Time');
    expect(html).toContain('America/New_York');
    expect(html).toContain(`Last updated ${NEW_BUSINESS_LAUNCH_TERMS_UPDATED}`);
    expect(html).toContain('support@cleanscheduler.com');
    expect(html).toContain('href="/privacy"');
    expect(html).toContain(`$${monthly * NEW_BUSINESS_LAUNCH_AWARD_MONTHS}`);
    expect(html).not.toContain('Draft for owner and lawyer review');
  });
});
