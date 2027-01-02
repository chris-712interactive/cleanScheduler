import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/server';
import { serverEnv } from '@/lib/env';
import { createDueCommissionResiduals } from '@/lib/commissions/residuals';
import { refreshOpenCommissionStatements } from '@/lib/commissions/statements';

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

  try {
    const admin = createAdminClient();
    const residuals = await createDueCommissionResiduals(admin);
    const statements = await refreshOpenCommissionStatements(admin);
    return NextResponse.json({
      ok: true,
      residualCreated: residuals.created,
      residualSkipped: residuals.skipped,
      statementsRefreshed: statements,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Commission residual job failed';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
