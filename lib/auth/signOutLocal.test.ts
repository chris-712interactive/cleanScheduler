import { describe, expect, it, vi } from 'vitest';
import { LOCAL_SIGN_OUT, signOutLocalSession } from '@/lib/auth/signOutLocal';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('signOutLocalSession', () => {
  it('signs out with local scope and never global', async () => {
    const signOut = vi.fn(async () => undefined);
    await signOutLocalSession({ signOut });
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(signOut).not.toHaveBeenCalledWith({ scope: 'global' });
    expect(LOCAL_SIGN_OUT).toEqual({ scope: 'local' });
  });

  it('uses local sign-out at every handoff cleanup site', () => {
    const files = [
      'app/marketing/sign-in/actions.ts',
      'app/marketing/auth/callback/route.ts',
      'app/marketing/auth/continue/page.tsx',
      'app/marketing/sign-in/mfa/page.tsx',
      'app/marketing/auth/handoff/route.ts',
      'lib/admin/masqueradeActions.ts',
    ];
    for (const file of files) {
      const source = readFileSync(resolve(process.cwd(), file), 'utf8');
      expect(source).toContain('signOutLocalSession');
      expect(source).not.toMatch(/auth\.signOut\(\s*\)/);
      expect(source).not.toContain("scope: 'global'");
    }
  });
});
