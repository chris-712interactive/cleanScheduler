import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { QUICKBOOKS_TOKEN_URL, readQuickBooksEnv } from '@/lib/quickbooks/config';
import { encryptQuickBooksToken, quickBooksCryptoConfigError } from '@/lib/quickbooks/crypto';
import { listQuickBooksServiceItems, readQuickBooksCompanyName } from '@/lib/quickbooks/items';
import { listQuickBooksTaxCodes } from '@/lib/quickbooks/taxCodes';
import { isQuickBooksSchemaMissing } from '@/lib/quickbooks/runner';
import {
  evaluateOAuthCallback,
  exchangeQuickBooksCode,
  hashQuickBooksOAuthState,
  QUICKBOOKS_STATE_COOKIE,
  quickBooksRedirectUri,
} from '@/lib/quickbooks/oauth';
import { OUTBOUND_SUPPRESSED_MESSAGE } from '@/lib/outbound/suppression';
import { isQuickBooksOutboundAllowed } from '@/lib/quickbooks/outbound';
import { getPublicOrigin } from '@/lib/portal/publicOrigin';
import { createAdminClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

function integrationsUrl(slug: string, query: string): string {
  return `${getPublicOrigin(slug)}/settings/integrations?${query}`;
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const queryState = url.searchParams.get('state');
  const code = url.searchParams.get('code')?.trim() ?? '';
  const realmId = url.searchParams.get('realmId')?.trim() ?? '';
  const jar = await cookies();
  const cookieState = jar.get(QUICKBOOKS_STATE_COOKIE)?.value ?? null;
  jar.set(QUICKBOOKS_STATE_COOKIE, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: url.protocol === 'https:',
    path: '/api/quickbooks',
    maxAge: 0,
  });

  if (!/^\d{1,32}$/.test(realmId) || code.length < 8 || code.length > 2048) {
    return new NextResponse('QuickBooks did not return a company.', { status: 400 });
  }

  const admin = createAdminClient();
  const stateHash = queryState ? hashQuickBooksOAuthState(queryState) : '';
  const { data: stored } = stateHash
    ? await admin
        .from('tenant_quickbooks_oauth_states')
        .select('id, tenant_id, user_id, state_hash, return_slug, expires_at, consumed_at')
        .eq('state_hash', stateHash)
        .maybeSingle()
    : { data: null };

  const decision = evaluateOAuthCallback({
    cookieState,
    queryState,
    stored: stored
      ? {
          stateHash: stored.state_hash,
          expiresAt: stored.expires_at,
          consumedAt: stored.consumed_at,
        }
      : null,
    now: new Date(),
  });
  if (!decision.ok || !stored) {
    const slug = stored?.return_slug;
    if (slug) {
      return NextResponse.redirect(
        integrationsUrl(slug, 'quickbooks=error&message=QuickBooks%20connect%20was%20rejected.'),
      );
    }
    return new NextResponse('QuickBooks connect was rejected.', { status: 400 });
  }

  const { data: consumed } = await admin
    .from('tenant_quickbooks_oauth_states')
    .update({ consumed_at: new Date().toISOString() })
    .eq('id', stored.id)
    .is('consumed_at', null)
    .select('id');
  if (!consumed?.length) {
    return NextResponse.redirect(
      integrationsUrl(
        stored.return_slug,
        'quickbooks=error&message=This%20connection%20attempt%20was%20already%20used.',
      ),
    );
  }

  if (!isQuickBooksOutboundAllowed({ targetUrl: QUICKBOOKS_TOKEN_URL })) {
    return NextResponse.redirect(
      integrationsUrl(
        stored.return_slug,
        `quickbooks=error&message=${encodeURIComponent(OUTBOUND_SUPPRESSED_MESSAGE)}`,
      ),
    );
  }
  const cryptoError = quickBooksCryptoConfigError();
  if (cryptoError) {
    return NextResponse.redirect(
      integrationsUrl(
        stored.return_slug,
        `quickbooks=error&message=${encodeURIComponent(cryptoError)}`,
      ),
    );
  }
  const config = readQuickBooksEnv();
  if (config.status !== 'ready') {
    return NextResponse.redirect(
      integrationsUrl(
        stored.return_slug,
        'quickbooks=error&message=QuickBooks%20is%20not%20configured.',
      ),
    );
  }

  try {
    const tokens = await exchangeQuickBooksCode({
      clientId: config.clientId,
      clientSecret: config.clientSecret,
      code,
      redirectUri: quickBooksRedirectUri(getPublicOrigin(null)),
    });
    const now = Date.now();
    const { data: existing } = await admin
      .from('tenant_quickbooks_connections')
      .select('realm_id, income_item_id, income_item_name')
      .eq('tenant_id', stored.tenant_id)
      .maybeSingle();
    const sameRealm = existing?.realm_id === realmId;
    let companyName: string | null = null;
    let serviceItems: { id: string; name: string }[] = [];
    let taxCodes: { id: string; name: string; taxable: boolean }[] | null = null;
    try {
      companyName = await readQuickBooksCompanyName({
        environment: config.environment,
        realmId,
        accessToken: tokens.accessToken,
      });
    } catch {
      companyName = null;
    }
    try {
      serviceItems = await listQuickBooksServiceItems({
        environment: config.environment,
        realmId,
        accessToken: tokens.accessToken,
      });
    } catch {
      serviceItems = [];
    }
    try {
      taxCodes = await listQuickBooksTaxCodes({
        environment: config.environment,
        realmId,
        accessToken: tokens.accessToken,
      });
    } catch {
      taxCodes = null;
    }

    const { error } = await admin.from('tenant_quickbooks_connections').upsert(
      {
        tenant_id: stored.tenant_id,
        realm_id: realmId,
        environment: config.environment,
        access_token_ciphertext: encryptQuickBooksToken(
          stored.tenant_id,
          'access',
          tokens.accessToken,
        ),
        refresh_token_ciphertext: encryptQuickBooksToken(
          stored.tenant_id,
          'refresh',
          tokens.refreshToken,
        ),
        access_token_expires_at: new Date(now + tokens.expiresIn * 1000).toISOString(),
        refresh_token_expires_at: new Date(now + tokens.refreshExpiresIn * 1000).toISOString(),
        company_name: companyName,
        service_items: serviceItems,
        connected_by_user_id: stored.user_id,
        disconnected_at: null,
        refresh_failed_at: null,
        income_item_id: sameRealm ? (existing?.income_item_id ?? null) : null,
        income_item_name: sameRealm ? (existing?.income_item_name ?? null) : null,
      },
      { onConflict: 'tenant_id' },
    );
    if (error) throw new Error('QuickBooks connection could not be saved.');

    const taxUpdate = !sameRealm
      ? {
          tax_codes: taxCodes ?? [],
          taxable_tax_code_id: null,
          taxable_tax_code_name: null,
          nontaxable_tax_code_id: null,
          nontaxable_tax_code_name: null,
        }
      : taxCodes
        ? { tax_codes: taxCodes }
        : null;
    if (taxUpdate) {
      const { error: taxError } = await admin
        .from('tenant_quickbooks_connections')
        .update(taxUpdate)
        .eq('tenant_id', stored.tenant_id);
      if (taxError && !isQuickBooksSchemaMissing(taxError)) {
        throw new Error('QuickBooks tax codes could not be saved.');
      }
    }

    if (existing && !sameRealm) {
      await admin
        .from('tenant_quickbooks_record_links')
        .update({
          qbo_id: null,
          sync_token: null,
          status: 'pending',
          next_attempt_at: new Date().toISOString(),
          attempt_count: 0,
          sync_claimed_at: null,
        })
        .eq('tenant_id', stored.tenant_id);
    }
    await admin.rpc('enqueue_quickbooks_backfill', { p_tenant: stored.tenant_id });
  } catch {
    return NextResponse.redirect(
      integrationsUrl(
        stored.return_slug,
        'quickbooks=error&message=QuickBooks%20could%20not%20be%20connected.',
      ),
    );
  }

  return NextResponse.redirect(integrationsUrl(stored.return_slug, 'quickbooks=connected'));
}
