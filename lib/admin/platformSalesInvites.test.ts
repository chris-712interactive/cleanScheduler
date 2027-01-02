import { describe, expect, it, vi } from 'vitest';
import {
  hashPlatformSalesInviteToken,
  mintPlatformSalesInviteToken,
  platformSalesInviteAcceptUrl,
} from '@/lib/admin/platformSalesInvites';

vi.mock('@/lib/portal/publicOrigin', () => ({
  getPublicOrigin: (subdomain: string | null) =>
    subdomain ? `http://${subdomain}.lvh.me:3000` : 'http://lvh.me:3000',
}));

describe('platform sales invite tokens', () => {
  it('hashes tokens and never uses the raw value as the digest', () => {
    const token = mintPlatformSalesInviteToken();
    const hash = hashPlatformSalesInviteToken(token);
    expect(hash).toHaveLength(64);
    expect(hash).not.toBe(token);
    expect(hashPlatformSalesInviteToken(token)).toBe(hash);
  });

  it('builds a single-use admin accept URL', () => {
    const url = platformSalesInviteAcceptUrl('abc+token');
    expect(url).toContain('/complete-sales-invite#token=');
    expect(url).not.toContain('?token=');
    expect(url).toContain(encodeURIComponent('abc+token'));
    expect(url.startsWith('http://admin.') || url.startsWith('https://admin.')).toBe(true);
  });
});
