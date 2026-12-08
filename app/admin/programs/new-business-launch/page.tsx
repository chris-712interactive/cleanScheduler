import Link from 'next/link';
import { PageHeader } from '@/components/portal/PageHeader';
import { Container } from '@/components/layout/Container';
import { Button } from '@/components/ui/Button';
import { requirePlatformAdmin } from '@/lib/auth/portalAccess';
import { loadLaunchApplications } from '@/lib/programs/loadLaunchProgram';
import {
  isLaunchCycleMonth,
  launchCycleMonth,
  launchStatusLabel,
  NEW_BUSINESS_LAUNCH_ADMIN_PATH,
  NEW_BUSINESS_LAUNCH_IMPACT_PATH,
  NEW_BUSINESS_LAUNCH_PROGRAM_NAME,
} from '@/lib/programs/newBusinessLaunch';
import { createAdminClient } from '@/lib/supabase/server';
import styles from './program.module.scss';

export const dynamic = 'force-dynamic';

function firstParam(value: string | string[] | undefined): string | undefined {
  if (!value) return undefined;
  return Array.isArray(value) ? value[0] : value;
}

export default async function LaunchProgramAdminPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requirePlatformAdmin(NEW_BUSINESS_LAUNCH_ADMIN_PATH);
  const requested = firstParam((await searchParams).cycle);
  const cycle =
    requested && isLaunchCycleMonth(`${requested}-01`)
      ? `${requested}-01`
      : requested && isLaunchCycleMonth(requested)
        ? requested
        : launchCycleMonth(new Date());
  const applications = await loadLaunchApplications(createAdminClient(), cycle);
  const label = cycle.slice(0, 7);

  return (
    <>
      <PageHeader
        title={NEW_BUSINESS_LAUNCH_PROGRAM_NAME}
        description="Review one month of applications. One winner per cycle."
        actions={
          <Button href={NEW_BUSINESS_LAUNCH_IMPACT_PATH} as="a" variant="secondary" size="sm">
            Impact report
          </Button>
        }
      />
      <Container size="lg">
        <form className={styles.cycle} method="get">
          <label className={styles.field}>
            Cycle
            <input className={styles.input} type="month" name="cycle" defaultValue={label} />
          </label>
          <Button type="submit" size="sm">
            Show month
          </Button>
        </form>
        {applications.length === 0 ? (
          <p className={styles.note}>No applications in {label}.</p>
        ) : (
          <ul className={styles.list}>
            {applications.map((application) => (
              <li key={application.id} className={styles.row}>
                <div>
                  <Link
                    className={styles.name}
                    href={`${NEW_BUSINESS_LAUNCH_ADMIN_PATH}/${application.id}`}
                  >
                    {application.business_legal_name}
                  </Link>
                  <p className={styles.meta}>
                    {application.city}, {application.state_code} · {application.email} ·{' '}
                    {launchStatusLabel(application.status)}
                  </p>
                </div>
                <p className={styles.meta}>
                  {application.score
                    ? `Need ${application.score.need} · Plan ${application.score.plan_quality} · Impact ${application.score.local_impact}`
                    : 'Not scored'}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Container>
    </>
  );
}
