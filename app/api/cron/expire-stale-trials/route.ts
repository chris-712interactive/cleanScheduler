import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/server';
import { serverEnv } from '@/lib/env';
import { expireStaleDbOnlyTrials } from '@/lib/billing/expireStaleTrials';
import { notifyDbOnlyTrialsEndingSoon } from '@/lib/billing/dbOnlyTrialReminders';
import { syncTrialExpiringSalesTasks } from '@/lib/admin/salesTrialExpiryTasks';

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
    const reminderResult = await notifyDbOnlyTrialsEndingSoon(admin);
    const salesTasks = await syncTrialExpiringSalesTasks(admin);
    const {
      promoteFoundingPrepaidAfterFreeDays,
      lockExpiredFoundingOffers,
      warnFoundingDeletionSoon,
      stopUnpaidFoundingFreeMonthCards,
    } = await import('@/lib/billing/foundingLifecycle');
    const { sendFoundingOfferReminders } = await import('@/lib/billing/foundingEmails');
    const foundingCardsStopped = await stopUnpaidFoundingFreeMonthCards(admin);
    const foundingPromoted = await promoteFoundingPrepaidAfterFreeDays(admin);
    const foundingReminders = await sendFoundingOfferReminders(admin);
    const foundingLocked = await lockExpiredFoundingOffers(admin);
    const foundingDeletionWarnings = await warnFoundingDeletionSoon(admin);
    const result = await expireStaleDbOnlyTrials(admin);
    return NextResponse.json({
      ok: true,
      reminderCount: reminderResult.notifiedTenantIds.length,
      reminderTenantIds: reminderResult.notifiedTenantIds,
      salesTrialTaskCount: salesTasks.taskCount,
      salesTrialLeadIds: salesTasks.leadIds,
      expiredCount: result.expiredTenantIds.length,
      expiredTenantIds: result.expiredTenantIds,
      foundingCardsStoppedCount: foundingCardsStopped.length,
      foundingPromotedCount: foundingPromoted.length,
      foundingReminderCount: foundingReminders.sentTenantIds.length,
      foundingReminderFailures: foundingReminders.failed,
      foundingLockedCount: foundingLocked.length,
      foundingDeletionWarningCount: foundingDeletionWarnings.length,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Expire trials failed';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
