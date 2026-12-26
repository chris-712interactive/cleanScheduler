import type { User } from '@supabase/supabase-js';
import { wrapPostLoginDestinationWithHandoff } from '@/lib/auth/postLoginHandoff';
import type { TenantRole } from '@/lib/auth/types';
import { getPublicOrigin } from '@/lib/portal/publicOrigin';
import { fieldEmployeeHomePath, isFieldEmployeeRole } from '@/lib/tenant/fieldEmployeeAccess';

export function employeeInviteLandingUrl(tenantSlug: string, role: TenantRole): string {
  const origin = getPublicOrigin(tenantSlug);
  if (isFieldEmployeeRole(role)) {
    return `${origin}${fieldEmployeeHomePath()}`;
  }
  return `${origin}/?welcome=1`;
}

export function signedInEmailMatchesInvite(
  signedInEmail: string | null | undefined,
  inviteEmail: string,
): boolean {
  const signedIn = signedInEmail?.trim().toLowerCase() ?? '';
  const invited = inviteEmail.trim().toLowerCase();
  return Boolean(signedIn && invited && signedIn === invited);
}

/**
 * After an invite is accepted on the apex host, mint a one-time handoff so the
 * tenant subdomain opens as the invited employee. Cookies stay host-only.
 */
export async function employeeInviteHandoffRedirectUrl(input: {
  user: User;
  tenantSlug: string;
  role: TenantRole;
  currentOrigin: string;
  signOutSourceSession: () => Promise<void>;
}): Promise<string> {
  return wrapPostLoginDestinationWithHandoff({
    user: input.user,
    destination: {
      url: employeeInviteLandingUrl(input.tenantSlug, input.role),
      kind: 'workspace',
      ctaLabel: 'Open workspace',
    },
    currentOrigin: input.currentOrigin,
    signOutSourceSession: input.signOutSourceSession,
  });
}
