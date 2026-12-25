import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  AUTH_HANDOFF_PATH,
  AUTH_HANDOFF_TTL_MS,
  authHandoffRedirect,
  createAuthHandoffTokenValue,
  hashAuthHandoffToken,
  isTrustedPlatformAuthHandoffOrigin,
  redeemAuthHandoff,
  requestAuthHandoffOrigin,
  sanitizeAuthHandoffNextPath,
  type AuthHandoffDeps,
  type StoredAuthHandoff,
} from '@/lib/auth/authHandoff';

const NOW = Date.parse('2026-12-25T15:00:00.000Z');
const USER = '11111111-1111-4111-8111-111111111111';
const HANDOFF = '22222222-2222-4222-8222-222222222222';
const TOKEN = 'handoff-token-value';
const WORKSPACE = 'http://qa-residential.lvh.me:3000';
const ADMIN = 'http://admin.lvh.me:3000';

beforeAll(() => {
  process.env.NEXT_PUBLIC_APP_ENV = process.env.NEXT_PUBLIC_APP_ENV ?? 'local';
  process.env.NEXT_PUBLIC_APP_DOMAIN = process.env.NEXT_PUBLIC_APP_DOMAIN ?? 'lvh.me:3000';
  process.env.NEXT_PUBLIC_SUPABASE_URL =
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? 'test-anon-key';
});

function handoff(overrides: Partial<StoredAuthHandoff> = {}): StoredAuthHandoff {
  return {
    id: HANDOFF,
    tokenHash: hashAuthHandoffToken(TOKEN),
    userId: USER,
    targetOrigin: WORKSPACE,
    nextPath: '/schedule',
    usedPasskey: false,
    mfaVerified: false,
    expiresAtMs: NOW + 30_000,
    consumedAtMs: null,
    ...overrides,
  };
}

function deps(overrides: Partial<AuthHandoffDeps> = {}): AuthHandoffDeps & {
  calls: string[];
  sessions: Array<{ usedPasskey: boolean; mfaVerified: boolean }>;
} {
  const calls: string[] = [];
  const sessions: Array<{ usedPasskey: boolean; mfaVerified: boolean }> = [];
  return {
    calls,
    sessions,
    findHandoffByHash: async (hash) => {
      calls.push(`find:${hash}`);
      return hash === hashAuthHandoffToken(TOKEN) ? handoff() : null;
    },
    loadUser: async () => ({ email: 'owner@example.test' }),
    markConsumed: async () => {
      calls.push('mark');
      return true;
    },
    releaseConsumed: async () => {
      calls.push('release');
    },
    establishSession: async (input) => {
      calls.push(`session:${input.email}`);
      sessions.push({ usedPasskey: input.usedPasskey, mfaVerified: input.mfaVerified });
      return true;
    },
    ...overrides,
  };
}

describe('auth handoff token', () => {
  it('stores a hash, not the token, and puts the token in the redirect once', () => {
    const token = createAuthHandoffTokenValue();
    const hash = hashAuthHandoffToken(token);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain(token);
    expect(token.length).toBeGreaterThan(20);
    const url = authHandoffRedirect(WORKSPACE, token);
    expect(url).toBe(`${WORKSPACE}${AUTH_HANDOFF_PATH}?handoff=${token}`);
    expect(AUTH_HANDOFF_TTL_MS).toBe(60_000);
  });

  it('accepts workspace, customer, and admin origins and rejects the apex and strangers', () => {
    expect(isTrustedPlatformAuthHandoffOrigin(WORKSPACE)).toBe(true);
    expect(isTrustedPlatformAuthHandoffOrigin('http://my.lvh.me:3000')).toBe(true);
    expect(isTrustedPlatformAuthHandoffOrigin(ADMIN)).toBe(true);
    expect(isTrustedPlatformAuthHandoffOrigin('http://lvh.me:3000')).toBe(false);
    expect(isTrustedPlatformAuthHandoffOrigin('http://www.lvh.me:3000')).toBe(false);
    expect(isTrustedPlatformAuthHandoffOrigin('https://evil.example')).toBe(false);
    expect(isTrustedPlatformAuthHandoffOrigin('http://admin.evil.lvh.me:3000')).toBe(false);
  });

  it('sanitizes next to a same-host path', () => {
    expect(sanitizeAuthHandoffNextPath('/schedule?view=today')).toBe('/schedule?view=today');
    expect(sanitizeAuthHandoffNextPath('https://evil.example/phish')).toBe('/');
    expect(sanitizeAuthHandoffNextPath('//evil.example')).toBe('/');
    expect(sanitizeAuthHandoffNextPath(`${WORKSPACE}/quotes`)).toBe('/quotes');
  });

  it('reads the browser host when the server is bound to 0.0.0.0', () => {
    expect(
      requestAuthHandoffOrigin({
        hostHeader: 'admin.lvh.me:3000',
        forwardedHost: null,
        forwardedProto: null,
        fallbackOrigin: 'http://0.0.0.0:3000',
      }),
    ).toBe(ADMIN);
    expect(
      requestAuthHandoffOrigin({
        hostHeader: 'admin.lvh.me:3000',
        forwardedHost: 'evil.example',
        forwardedProto: null,
        fallbackOrigin: 'http://0.0.0.0:3000',
      }),
    ).toBe(ADMIN);
  });
});

describe('redeemAuthHandoff', () => {
  it('redeems a valid token and establishes the session', async () => {
    const fake = deps();
    const result = await redeemAuthHandoff(
      { token: TOKEN, expectedOrigin: WORKSPACE, nowMs: NOW },
      fake,
    );
    expect(result).toEqual({
      ok: true,
      nextPath: '/schedule',
      usedPasskey: false,
      mfaVerified: false,
      userId: USER,
    });
    expect(fake.calls).toEqual([
      `find:${hashAuthHandoffToken(TOKEN)}`,
      'mark',
      'session:owner@example.test',
    ]);
  });

  it('rejects a reused token before establishing a session', async () => {
    const fake = deps({
      findHandoffByHash: async () => handoff({ consumedAtMs: NOW - 1000 }),
    });
    const result = await redeemAuthHandoff(
      { token: TOKEN, expectedOrigin: WORKSPACE, nowMs: NOW },
      fake,
    );
    expect(result).toEqual({ ok: false, reason: 'reused' });
    expect(fake.calls).not.toContain('mark');
  });

  it('rejects an expired token', async () => {
    const fake = deps({
      findHandoffByHash: async () => handoff({ expiresAtMs: NOW }),
    });
    const result = await redeemAuthHandoff(
      { token: TOKEN, expectedOrigin: WORKSPACE, nowMs: NOW },
      fake,
    );
    expect(result).toEqual({ ok: false, reason: 'expired' });
    expect(fake.calls).not.toContain('mark');
  });

  it('rejects a token presented on the wrong host', async () => {
    const fake = deps();
    const result = await redeemAuthHandoff(
      { token: TOKEN, expectedOrigin: ADMIN, nowMs: NOW },
      fake,
    );
    expect(result).toEqual({ ok: false, reason: 'wrong_origin' });
    expect(fake.calls).not.toContain('mark');
  });

  it('propagates the passkey and MFA flags onto the new session', async () => {
    const fake = deps({
      findHandoffByHash: async () => handoff({ usedPasskey: true, mfaVerified: true }),
    });
    const result = await redeemAuthHandoff(
      { token: TOKEN, expectedOrigin: WORKSPACE, nowMs: NOW },
      fake,
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.usedPasskey).toBe(true);
      expect(result.mfaVerified).toBe(true);
    }
    expect(fake.sessions).toEqual([{ usedPasskey: true, mfaVerified: true }]);
  });

  it('releases the claim when session creation fails', async () => {
    const fake = deps({
      establishSession: async () => false,
    });
    const result = await redeemAuthHandoff(
      { token: TOKEN, expectedOrigin: WORKSPACE, nowMs: NOW },
      fake,
    );
    expect(result).toEqual({ ok: false, reason: 'session_not_established' });
    expect(fake.calls).toContain('release');
  });
});

describe('auth handoff wiring', () => {
  it('keeps /auth/handoff public, host-only, and strips the query elsewhere', () => {
    const proxy = readFileSync(resolve(process.cwd(), 'proxy.ts'), 'utf8');
    expect(proxy).toContain("'/auth/handoff'");
    expect(proxy).toContain('isAuthHandoff');
    expect(proxy).toContain('!isAuthHandoff');
    const route = readFileSync(
      resolve(process.cwd(), 'app/marketing/auth/handoff/route.ts'),
      'utf8',
    );
    expect(route).toContain('requestAuthHandoffOrigin');
    expect(route).toContain('delete rest.domain');
    expect(route).toContain("url.searchParams.delete('handoff')");
    expect(route).toContain('user_passkey_sessions');
    expect(route).toContain('user_authenticator_sessions');
    expect(route).not.toContain('console.');
    const masquerade = readFileSync(
      resolve(process.cwd(), 'lib/auth/redeemMasqueradeHandoff.ts'),
      'utf8',
    );
    expect(masquerade).toContain('masquerade_handoff_tokens');
  });
});
