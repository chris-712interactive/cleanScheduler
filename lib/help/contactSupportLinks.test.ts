import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/portal/publicOrigin', () => ({
  getPublicOrigin: (subdomain: string | null) =>
    subdomain ? `https://${subdomain}.example.test` : 'https://example.test',
}));

import { helpContactSupportLinks } from '@/lib/help/contactSupportLinks';

describe('help contact support links', () => {
  it('links owners and admins to workspace support settings', () => {
    expect(
      helpContactSupportLinks([
        { slug: 'acme', name: 'Acme Cleaning', role: 'owner' },
        { slug: 'north', name: 'North Clean', role: 'admin' },
        { slug: 'field', name: 'Field Co', role: 'employee' },
      ]),
    ).toEqual([
      { href: 'https://acme.example.test/settings/support', label: 'Acme Cleaning' },
      { href: 'https://north.example.test/settings/support', label: 'North Clean' },
    ]);
  });
});
