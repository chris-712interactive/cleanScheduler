import { NextResponse } from 'next/server';
import { authorizeUpcomingQuoteHolds } from '@/lib/booking/authorizeUpcomingQuotes';
import type { QuoteStripe } from '@/lib/booking/quoteCapture';
import { serverEnv } from '@/lib/env';
import { getStripe } from '@/lib/stripe/server';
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
  const stripe = getStripe();
  if (!stripe) {
    return NextResponse.json({ authorized: 0, errors: 0, skipped: 'stripe' });
  }
  try {
    const result = await authorizeUpcomingQuoteHolds(
      createAdminClient(),
      stripe as unknown as QuoteStripe,
    );
    return NextResponse.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Authorization failed';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
