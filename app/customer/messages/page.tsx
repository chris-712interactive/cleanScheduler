import { PageHeader } from '@/components/portal/PageHeader';
import { Card } from '@/components/ui/Card';
import { Stack } from '@/components/layout/Stack';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { FeedbackToasts } from '@/components/ui/FeedbackToast';
import { requirePortalAccess } from '@/lib/auth/portalAccess';
import { getCustomerPortalContext } from '@/lib/customer/customerContext';
import {
  CUSTOMER_PORTAL_LOAD_ERROR,
  logCustomerPortalError,
} from '@/lib/customer/customerPortalErrors';
import { loadCustomerSupportThreads } from '@/lib/customer/loadCustomerSupportThreads';
import { createAdminClient } from '@/lib/supabase/server';
import { redirect } from 'next/navigation';
import { formatWorkspaceDateTime } from '@/lib/datetime/formatInTimeZone';
import { SupportPushToggle } from '@/components/messaging/SupportPushToggle';
import { CustomerNewMessageForm } from './CustomerNewMessageForm';
import styles from './messages.module.scss';

export const dynamic = 'force-dynamic';

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function firstParam(value: string | string[] | undefined): string | undefined {
  if (!value) return undefined;
  return Array.isArray(value) ? value[0] : value;
}

export default async function CustomerMessagesPage({ searchParams }: PageProps) {
  const auth = await requirePortalAccess('customer', '/messages');
  const ctx = await getCustomerPortalContext(auth.user.id);
  if (!ctx) redirect('/access-denied?reason=no_customer_profile');

  const sp = await searchParams;
  const err = firstParam(sp.error) === '1';
  const defaultCustomerId = firstParam(sp.customer_id)?.trim() ?? '';
  const defaultSubject = firstParam(sp.subject)?.trim() ?? '';
  const page = Math.max(1, Number.parseInt(firstParam(sp.page) ?? '1', 10) || 1);

  const admin = createAdminClient();
  const {
    threads: list,
    error,
    hasMore,
  } = await loadCustomerSupportThreads(admin, ctx.customerIds, page);
  if (error) {
    logCustomerPortalError('messages.list', error);
  }

  return (
    <div className={styles.messagesPage}>
      <PageHeader
        title="Messages"
        description="Start a conversation with any cleaning company you are linked to."
      />

      <FeedbackToasts
        messages={[
          err
            ? {
                title: 'Please pick a cleaning company, add a subject, and write a message.',
                variant: 'danger',
              }
            : null,
        ]}
      />

      <SupportPushToggle description="Hear about replies from your cleaning company when this tab is closed." />

      <Card title="New conversation">
        <CustomerNewMessageForm
          providers={ctx.links.map((link) => ({
            customerId: link.customerId,
            tenantName: link.tenantName,
          }))}
          defaultCustomerId={defaultCustomerId}
          defaultSubject={defaultSubject}
        />
      </Card>

      {error ? (
        <Card title="Could not load threads">
          <p className={styles.muted}>{CUSTOMER_PORTAL_LOAD_ERROR}</p>
        </Card>
      ) : !list.length ? (
        <EmptyState
          title="No threads yet"
          description="When you message a cleaning company, the conversation appears here."
        />
      ) : (
        <Stack gap={3}>
          <h2 className={styles.sectionTitle}>Recent</h2>
          {list.map((t) => (
            <Card
              key={t.id}
              title={t.subject}
              description={t.tenants?.name ?? 'Cleaning company'}
              actions={
                <Button variant="secondary" size="sm" as="a" href={`/messages/${t.id}`}>
                  Open
                </Button>
              }
            >
              <p className={styles.muted}>
                Started {formatWorkspaceDateTime(t.created_at, t.tenants?.timezone)}
              </p>
            </Card>
          ))}
          <p className={styles.muted}>
            {page > 1 ? <a href={`/messages?page=${page - 1}`}>Previous</a> : null}
            {page > 1 && hasMore ? ' · ' : null}
            {hasMore ? <a href={`/messages?page=${page + 1}`}>Next</a> : null}
          </p>
        </Stack>
      )}
    </div>
  );
}
