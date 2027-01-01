import { NextResponse } from 'next/server';
import { requirePortalAccess } from '@/lib/auth/portalAccess';
import { getCustomerPortalContext } from '@/lib/customer/customerContext';
import { loadCustomerCleaningCtas } from '@/lib/customer/customerInstantBookingCta';
import { createAdminClient } from '@/lib/supabase/server';
import { createAuthHandoffToken, trustedAuthHandoffOrigin } from '@/lib/auth/authHandoffStore';
import { authHandoffRedirect } from '@/lib/auth/authHandoff';
import { getSessionFactors } from '@/lib/auth/sessionFactors';
import { sessionUsedPasskey } from '@/lib/auth/tenantAuthPolicy';
import { getPublicOrigin } from '@/lib/portal/publicOrigin';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const auth = await requirePortalAccess('customer', '/visits/book');
  const ctx = await getCustomerPortalContext(auth.user.id);
  const url = new URL(request.url);
  const customerId = url.searchParams.get('customer')?.trim() ?? '';
  const link = ctx?.links.find((row) => row.customerId === customerId) ?? ctx?.links[0];
  if (!link) {
    return NextResponse.redirect(new URL('/visits', url.origin));
  }

  const admin = createAdminClient();
  const cta = (await loadCustomerCleaningCtas(admin, [link], auth.user.id))[0];
  if (!cta?.instantBooking) {
    return NextResponse.redirect(
      new URL(`/visits/request-cleaning?customer=${link.customerId}`, url.origin),
    );
  }

  if (cta.mode === 'instant') {
    return NextResponse.redirect(cta.href);
  }

  const targetOrigin = await trustedAuthHandoffOrigin(getPublicOrigin(link.tenantSlug));
  if (!targetOrigin) {
    return NextResponse.redirect(
      new URL(`/visits/request-cleaning?customer=${link.customerId}`, url.origin),
    );
  }

  const factors = await getSessionFactors();
  const token = await createAuthHandoffToken({
    userId: auth.user.id,
    targetOrigin,
    nextPath: '/book',
    usedPasskey: sessionUsedPasskey(factors.amrMethods),
    mfaVerified: factors.authenticatorVerifiedThisSession,
  });
  if (!token) {
    return NextResponse.redirect(
      new URL(`/visits/request-cleaning?customer=${link.customerId}`, url.origin),
    );
  }

  return NextResponse.redirect(authHandoffRedirect(targetOrigin, token));
}
