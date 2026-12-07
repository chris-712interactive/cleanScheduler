import { describe, expect, it } from 'vitest';
import { clientAddress } from '@/lib/mcp/rateLimit';

function registrationRequest(headers: Record<string, string>): Request {
  return new Request('http://lvh.me:3000/api/mcp/oauth/register', { headers });
}

describe('clientAddress', () => {
  it('does not let a spoofed X-Forwarded-For reset the registration bucket', () => {
    const trusted = registrationRequest({
      'x-forwarded-for': '198.51.100.9, 10.0.0.1',
      'x-real-ip': '203.0.113.10',
    });
    const rotated = registrationRequest({
      'x-forwarded-for': '203.0.113.99',
      'x-real-ip': '203.0.113.10',
    });
    expect(clientAddress(trusted)).toBe('203.0.113.10');
    expect(clientAddress(rotated)).toBe(clientAddress(trusted));

    const vercel = registrationRequest({
      'x-forwarded-for': '198.51.100.9',
      'x-vercel-forwarded-for': '203.0.113.10',
    });
    const vercelRotated = registrationRequest({
      'x-forwarded-for': '192.0.2.50',
      'x-vercel-forwarded-for': '203.0.113.10',
    });
    expect(clientAddress(vercel)).toBe('203.0.113.10');
    expect(clientAddress(vercelRotated)).toBe(clientAddress(vercel));
  });

  it('ignores X-Forwarded-For when the platform has not named a client IP', () => {
    expect(clientAddress(registrationRequest({ 'x-forwarded-for': '198.51.100.9' }))).toBe(
      'unknown',
    );
    expect(clientAddress(registrationRequest({ 'x-forwarded-for': '192.0.2.8' }))).toBe('unknown');
  });
});
