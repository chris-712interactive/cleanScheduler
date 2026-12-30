import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/app/marketing/legal.module.scss', () => ({
  default: new Proxy(
    {},
    {
      get: (_target, prop) => String(prop),
    },
  ),
}));

import TermsOfServicePage from '@/app/marketing/terms/page';

describe('terms of service page', () => {
  it('names the operator, Florida venue, and January 15, 2027 effective date', () => {
    const html = renderToStaticMarkup(createElement(TermsOfServicePage));

    expect(html).toContain('Carline Dad Enterprises, LLC');
    expect(html).toContain('CARLINE DAD ENTERPRISES, LLC AND ITS SUPPLIERS');
    expect(html).toContain('Florida');
    expect(html).toContain('Lee County');
    expect(html).toContain(
      'These Terms apply right away to accounts created on or after the date above. For existing accounts, they take effect on January 15, 2027.',
    );
    expect(html).toContain('Last updated: December 31, 2026');
    expect(html).not.toContain('Delaware');
  });
});
