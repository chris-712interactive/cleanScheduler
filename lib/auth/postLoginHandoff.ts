import type { User } from '@supabase/supabase-js';
import { authHandoffRedirect, sanitizeAuthHandoffNextPath } from '@/lib/auth/authHandoff';
import { createAuthHandoffToken, trustedAuthHandoffOrigin } from '@/lib/auth/authHandoffStore';
import { getSessionFactors } from '@/lib/auth/sessionFactors';
import { sessionUsedPasskey } from '@/lib/auth/tenantAuthPolicy';
import type { PostLoginDestination } from '@/lib/auth/resolvePostLoginDestination';
import { resolvePostLoginDestinationForUser } from '@/lib/auth/resolvePostLoginDestination';

function destinationOrigin(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

function destinationNextPath(url: string): string {
  try {
    const parsed = new URL(url);
    return sanitizeAuthHandoffNextPath(`${parsed.pathname}${parsed.search}${parsed.hash}` || '/');
  } catch {
    return '/';
  }
}

/**
 * After `resolvePostLoginDestinationForUser`, mint a one-time handoff when the
 * destination is a different trusted Clean Scheduler host. Same-host sign-in
 * keeps the destination URL unchanged. The apex session is signed out only
 * after the token is stored.
 */
export async function wrapPostLoginDestinationWithHandoff(input: {
  user: User;
  destination: PostLoginDestination;
  currentOrigin: string;
  signOutSourceSession: () => Promise<void>;
}): Promise<string> {
  const targetOrigin = destinationOrigin(input.destination.url);
  const currentOrigin = destinationOrigin(input.currentOrigin) ?? input.currentOrigin;
  if (!targetOrigin || targetOrigin === currentOrigin) {
    return input.destination.url;
  }

  const trusted = await trustedAuthHandoffOrigin(targetOrigin);
  if (!trusted) return input.destination.url;

  const factors = await getSessionFactors();
  const token = await createAuthHandoffToken({
    userId: input.user.id,
    targetOrigin: trusted,
    nextPath: destinationNextPath(input.destination.url),
    usedPasskey: sessionUsedPasskey(factors.amrMethods),
    mfaVerified: factors.authenticatorVerifiedThisSession,
  });
  if (!token) return input.destination.url;

  await input.signOutSourceSession();
  return authHandoffRedirect(trusted, token);
}

export async function resolvePostLoginRedirectUrl(input: {
  user: User;
  nextPath: string;
  currentOrigin: string;
  signOutSourceSession: () => Promise<void>;
}): Promise<string> {
  const destination = await resolvePostLoginDestinationForUser({
    user: input.user,
    nextPath: input.nextPath,
    currentOrigin: input.currentOrigin,
  });
  return wrapPostLoginDestinationWithHandoff({
    user: input.user,
    destination,
    currentOrigin: input.currentOrigin,
    signOutSourceSession: input.signOutSourceSession,
  });
}
