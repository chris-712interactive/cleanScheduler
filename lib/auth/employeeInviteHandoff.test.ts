import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  employeeInviteLandingUrl,
  signedInEmailMatchesInvite,
} from '@/lib/auth/employeeInviteHandoff';

beforeAll(() => {
  process.env.NEXT_PUBLIC_APP_ENV = process.env.NEXT_PUBLIC_APP_ENV ?? 'local';
  process.env.NEXT_PUBLIC_APP_DOMAIN = process.env.NEXT_PUBLIC_APP_DOMAIN ?? 'lvh.me:3000';
  process.env.NEXT_PUBLIC_SUPABASE_URL =
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? 'test-anon-key';
});

describe('employee invite handoff helpers', () => {
  it('lands field employees on today and office roles on the workspace home', () => {
    expect(employeeInviteLandingUrl('qa-residential', 'employee')).toBe(
      'http://qa-residential.lvh.me:3000/schedule?employee=me&view=today',
    );
    expect(employeeInviteLandingUrl('qa-residential', 'admin')).toBe(
      'http://qa-residential.lvh.me:3000/?welcome=1',
    );
  });

  it('treats a different signed-in email as a mismatch', () => {
    expect(signedInEmailMatchesInvite('Owner@Example.TEST', 'owner@example.test')).toBe(true);
    expect(signedInEmailMatchesInvite('owner@example.test', 'cleaner@example.test')).toBe(false);
    expect(signedInEmailMatchesInvite(null, 'cleaner@example.test')).toBe(false);
  });

  it('mints a handoff from both invite accept paths', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'app/marketing/complete-employee-invite/actions.ts'),
      'utf8',
    );
    expect(source).toContain('employeeInviteHandoffRedirectUrl');
    expect(source).toContain('signOutLocalSession');
    expect(source).not.toMatch(/domain:\s*['"]\.(cleanscheduler\.com|lvh\.me)/);
  });
});
