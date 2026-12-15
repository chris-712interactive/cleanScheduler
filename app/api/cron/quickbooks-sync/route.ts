import { NextResponse } from 'next/server';
import { serverEnv } from '@/lib/env';
import { isQuickBooksConfigured } from '@/lib/quickbooks/config';
import { isQuickBooksOutboundAllowed } from '@/lib/quickbooks/outbound';
import { syncAllQuickBooksConnections } from '@/lib/quickbooks/runner';
import { createAdminClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const secret = serverEnv.CRON_SECRET?.trim();
  if (!secret) {
    return NextResponse.json({ error: 'CRON_SECRET is not configured' }, { status: 501 });
  }
  const auth = request.headers.get('authorization');
  if (auth !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (!isQuickBooksOutboundAllowed()) {
    return NextResponse.json({ suppressed: true, tenants: 0, processed: 0, failed: 0 });
  }

  if (!isQuickBooksConfigured()) {
    return NextResponse.json({ error: 'QuickBooks is not configured' }, { status: 501 });
  }

  try {
    const admin = createAdminClient();
    const result = await syncAllQuickBooksConnections(admin);
    return NextResponse.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'QuickBooks sync failed';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
