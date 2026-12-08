import Link from 'next/link';
import { PageHeader } from '@/components/portal/PageHeader';
import { Container } from '@/components/layout/Container';
import { Stack } from '@/components/layout/Stack';
import { Button } from '@/components/ui/Button';
import { requirePlatformAdmin } from '@/lib/auth/portalAccess';
import { loadLaunchImpactRows } from '@/lib/programs/loadLaunchProgram';
import {
  NEW_BUSINESS_LAUNCH_ADMIN_PATH,
  NEW_BUSINESS_LAUNCH_IMPACT_PATH,
  NEW_BUSINESS_LAUNCH_PROGRAM_NAME,
} from '@/lib/programs/newBusinessLaunch';
import { createAdminClient } from '@/lib/supabase/server';
import { saveLaunchCheckinAction } from '../actions';
import styles from '../program.module.scss';

export const dynamic = 'force-dynamic';

function firstParam(value: string | string[] | undefined): string | undefined {
  if (!value) return undefined;
  return Array.isArray(value) ? value[0] : value;
}

export default async function LaunchImpactPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requirePlatformAdmin(NEW_BUSINESS_LAUNCH_IMPACT_PATH);
  const rows = await loadLaunchImpactRows(createAdminClient());
  const error = firstParam((await searchParams).error);
  const saved = firstParam((await searchParams).saved);
  const admin = createAdminClient();
  const { data: awards } = await admin
    .from('launch_program_awards')
    .select('id, starts_on, application_id')
    .neq('applied_via', 'pending');
  const applicationIds = (awards ?? []).map((award) => award.application_id);
  const { data: winners } = applicationIds.length
    ? await admin
        .from('launch_program_applications')
        .select('id, business_legal_name')
        .in('id', applicationIds)
    : { data: [] as { id: string; business_legal_name: string }[] };
  const winnerName = new Map((winners ?? []).map((row) => [row.id, row.business_legal_name]));

  return (
    <>
      <PageHeader
        title="Launch program impact"
        description={`${NEW_BUSINESS_LAUNCH_PROGRAM_NAME}. Applicants, winners, award dates, and 6- and 12-month check-ins.`}
        actions={
          <Button href={`${NEW_BUSINESS_LAUNCH_IMPACT_PATH}/export`} as="a" size="sm">
            Download CSV
          </Button>
        }
      />
      <Container size="lg">
        <Stack gap={4}>
          <p className={styles.note}>
            <Link href={NEW_BUSINESS_LAUNCH_ADMIN_PATH}>Applications</Link>
          </p>
          {error ? <p className={styles.error}>{error}</p> : null}
          {saved ? <p className={styles.ok}>Check-in saved.</p> : null}
          {rows.length === 0 ? (
            <p className={styles.note}>No applications yet.</p>
          ) : (
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Cycle</th>
                  <th>Applicants</th>
                  <th>Winner</th>
                  <th>Award</th>
                  <th>6 months</th>
                  <th>12 months</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.cycle}>
                    <td>{row.cycle}</td>
                    <td>{row.applicants}</td>
                    <td>
                      {row.winnerBusiness}
                      {row.winnerEmail ? (
                        <div className={styles.note}>{row.winnerEmail}</div>
                      ) : null}
                    </td>
                    <td>
                      {row.awardStarts ? `${row.awardStarts} to ${row.awardEnds}` : 'Not applied'}
                    </td>
                    <td>
                      {row.activeAt6
                        ? `Active ${row.activeAt6}, subscribed ${row.subscribedAt6}`
                        : ''}
                      {row.jobsAddedAt6 ? `, ${row.jobsAddedAt6} jobs` : ''}
                      {row.customersServedAt6 ? `, ${row.customersServedAt6} customers` : ''}
                    </td>
                    <td>
                      {row.activeAt12
                        ? `Active ${row.activeAt12}, subscribed ${row.subscribedAt12}`
                        : ''}
                      {row.jobsAddedAt12 ? `, ${row.jobsAddedAt12} jobs` : ''}
                      {row.customersServedAt12 ? `, ${row.customersServedAt12} customers` : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {(awards ?? []).map((award) => {
            const business = winnerName.get(award.application_id) ?? 'Winner';
            return (
              <Stack key={award.id} gap={3}>
                <h2 className={styles.meta}>Check-in for {business}</h2>
                {[6, 12].map((months) => (
                  <form key={months} action={saveLaunchCheckinAction} className={styles.form}>
                    <input type="hidden" name="award_id" value={award.id} />
                    <input type="hidden" name="months_after" value={months} />
                    <p className={styles.meta}>{months}-month survey</p>
                    <label className={styles.field}>
                      Jobs added
                      <input className={styles.input} name="jobs_added" type="number" min={0} />
                    </label>
                    <label className={styles.field}>
                      Customers served
                      <input
                        className={styles.input}
                        name="customers_served"
                        type="number"
                        min={0}
                      />
                    </label>
                    <div className={styles.checks}>
                      <label>
                        <input name="still_active" type="checkbox" /> Still active
                      </label>
                      <label>
                        <input name="still_subscribed" type="checkbox" /> Still subscribed
                      </label>
                    </div>
                    <label className={styles.field}>
                      Notes
                      <textarea className={styles.textarea} name="notes" />
                    </label>
                    <Button type="submit" size="sm">
                      Save {months}-month check-in
                    </Button>
                  </form>
                ))}
              </Stack>
            );
          })}
        </Stack>
      </Container>
    </>
  );
}
