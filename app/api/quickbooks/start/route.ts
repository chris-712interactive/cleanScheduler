import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { readQuickBooksEnv } from '@/lib/quickbooks/config';
import {
  hashQuickBooksOAuthState,
  QUICKBOOKS_STATE_COOKIE,
  QUICKBOOKS_STATE_TTL_MS,
  quickBooksAuthorizeUrl,
  quickBooksRedirectUri,
} from '@/lib/quickbooks/oauth';
import { getPublicOrigin } from '@/lib/portal/publicOrigin';
import { createAdminClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const state = new URL(request.url).searchParams.get('state')?.trim() ?? '';
  if (!/^[A-Za-z0-9_-]{20,200}$/.test(state)) {
    return new NextResponse('QuickBooks connection could not be started.', { status: 400 });
  }
  const config = readQuickBooksEnv();
  if (config.status !== 'ready') {
    return new NextResponse('QuickBooks is not configured.', { status: 404 });
  }

  const admin = createAdminClient();
  const { data } = await admin
    .from('tenant_quickbooks_oauth_states')
    .select('id, expires_at, consumed_at')
    .eq('state_hash', hashQuickBooksOAuthState(state))
    .maybeSingle();
  if (!data || data.consumed_at || Date.parse(data.expires_at) <= Date.now()) {
    return new NextResponse(
      'This QuickBooks connection attempt expired. Start again from Integrations.',
      {
        status: 400,
      },
    );
  }

  const jar = await cookies();
  const secure = new URL(request.url).protocol === 'https:';
  jar.set(QUICKBOOKS_STATE_COOKIE, state, {
    httpOnly: true,
    sameSite: 'lax',
    secure,
    path: '/api/quickbooks',
    maxAge: Math.ceil(QUICKBOOKS_STATE_TTL_MS / 1000),
  });

  const destination = quickBooksAuthorizeUrl({
    clientId: config.clientId,
    redirectUri: quickBooksRedirectUri(getPublicOrigin(null)),
    state,
  });
  return NextResponse.redirect(destination);
}
