import { requirePlatformAdmin } from '@/lib/auth/portalAccess';
import { buildLaunchImpactCsv } from '@/lib/programs/launchProgramCsv';
import { loadLaunchImpactRows } from '@/lib/programs/loadLaunchProgram';
import { NEW_BUSINESS_LAUNCH_IMPACT_PATH } from '@/lib/programs/newBusinessLaunch';
import { createAdminClient } from '@/lib/supabase/server';

export async function GET() {
  await requirePlatformAdmin(NEW_BUSINESS_LAUNCH_IMPACT_PATH);
  const csv = buildLaunchImpactCsv(await loadLaunchImpactRows(createAdminClient()));
  return new Response(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="new-business-launch-impact.csv"',
      'Cache-Control': 'no-store',
    },
  });
}
