import Link from 'next/link';
import { notFound } from 'next/navigation';
import { PageHeader } from '@/components/portal/PageHeader';
import { Container } from '@/components/layout/Container';
import { Stack } from '@/components/layout/Stack';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { requirePlatformAdmin } from '@/lib/auth/portalAccess';
import { loadLaunchApplication } from '@/lib/programs/loadLaunchProgram';
import {
  LAUNCH_APPLICATION_STATUSES,
  launchStatusLabel,
  NEW_BUSINESS_LAUNCH_ADMIN_PATH,
  NEW_BUSINESS_LAUNCH_PROGRAM_NAME,
} from '@/lib/programs/newBusinessLaunch';
import { createAdminClient } from '@/lib/supabase/server';
import { awardLaunchWinnerAction, saveLaunchScoreAction, setLaunchStatusAction } from '../actions';
import styles from '../program.module.scss';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function firstParam(value: string | string[] | undefined): string | undefined {
  if (!value) return undefined;
  return Array.isArray(value) ? value[0] : value;
}

export default async function LaunchApplicationPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requirePlatformAdmin(NEW_BUSINESS_LAUNCH_ADMIN_PATH);
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const loaded = await loadLaunchApplication(createAdminClient(), id);
  if (!loaded) notFound();
  const { application, score, award } = loaded;
  const query = await searchParams;
  const error = firstParam(query.error);
  const saved = firstParam(query.saved);

  return (
    <>
      <PageHeader
        title={application.business_legal_name}
        description={`${NEW_BUSINESS_LAUNCH_PROGRAM_NAME} · ${application.cycle_month.slice(0, 7)} · ${launchStatusLabel(application.status)}`}
      />
      <Container size="md">
        <Stack gap={4}>
          <p className={styles.note}>
            <Link href={NEW_BUSINESS_LAUNCH_ADMIN_PATH}>All applications</Link>
          </p>
          {error ? <p className={styles.error}>{error}</p> : null}
          {saved ? <p className={styles.ok}>Saved.</p> : null}
          <Card title="Application">
            <Stack gap={2}>
              <p className={styles.meta}>
                {application.owner_name} · {application.email} · {application.phone}
              </p>
              <p className={styles.meta}>
                {application.city}, {application.state_code} · registered {application.formed_on} ·{' '}
                {application.registration_number}
                {application.ein ? ` · EIN ${application.ein}` : ''}
              </p>
              <p>{application.services}</p>
              <p>{application.plans_and_impact}</p>
              <p>
                <Link href={`${NEW_BUSINESS_LAUNCH_ADMIN_PATH}/${application.id}/proof`}>
                  View proof
                </Link>{' '}
                <span className={styles.note}>Opens a short-lived link.</span>
              </p>
            </Stack>
          </Card>
          <Card title="Rubric">
            <form action={saveLaunchScoreAction} className={styles.form}>
              <input type="hidden" name="application_id" value={application.id} />
              <div className={styles.grid}>
                <label className={styles.field}>
                  Need (1–5)
                  <input
                    className={styles.input}
                    name="need"
                    type="number"
                    min={1}
                    max={5}
                    defaultValue={score?.need ?? 3}
                  />
                </label>
                <label className={styles.field}>
                  Plan quality (1–5)
                  <input
                    className={styles.input}
                    name="plan_quality"
                    type="number"
                    min={1}
                    max={5}
                    defaultValue={score?.plan_quality ?? 3}
                  />
                </label>
                <label className={styles.field}>
                  Local impact (1–5)
                  <input
                    className={styles.input}
                    name="local_impact"
                    type="number"
                    min={1}
                    max={5}
                    defaultValue={score?.local_impact ?? 3}
                  />
                </label>
                <label className={styles.field}>
                  Notes
                  <textarea
                    className={styles.textarea}
                    name="notes"
                    defaultValue={score?.notes ?? ''}
                  />
                </label>
              </div>
              <Button type="submit">Save score</Button>
            </form>
          </Card>
          <Card title="Status">
            <form action={setLaunchStatusAction} className={styles.form}>
              <input type="hidden" name="application_id" value={application.id} />
              <label className={styles.field}>
                Status
                <select className={styles.select} name="status" defaultValue={application.status}>
                  {LAUNCH_APPLICATION_STATUSES.map((status) => (
                    <option key={status} value={status}>
                      {launchStatusLabel(status)}
                    </option>
                  ))}
                </select>
              </label>
              <p className={styles.note}>
                One winner per month. Score the rubric before choosing a winner.
              </p>
              <Button type="submit">Save status</Button>
            </form>
          </Card>
          <Card title="Award">
            {award ? (
              <p className={styles.meta}>
                {award.applied_via === 'subscription'
                  ? 'Applied to subscription'
                  : 'Promotion code'}{' '}
                {award.promotion_code ?? award.coupon_id}. {award.starts_on} through {award.ends_on}
                .
              </p>
            ) : (
              <form action={awardLaunchWinnerAction} className={styles.form}>
                <input type="hidden" name="application_id" value={application.id} />
                <label className={styles.field}>
                  Workspace address
                  <input
                    className={styles.input}
                    name="tenant_slug"
                    type="text"
                    placeholder="north-star"
                  />
                </label>
                <p className={styles.note}>
                  Applies the six-month Starter coupon to an existing subscription, or creates a
                  one-time promotion code for checkout.
                </p>
                <Button type="submit">Apply award</Button>
              </form>
            )}
          </Card>
        </Stack>
      </Container>
    </>
  );
}
