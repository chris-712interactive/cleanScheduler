import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { SupportMessageReplyComposer } from '@/components/messaging/SupportMessageReplyComposer';
import { FeedbackToasts } from '@/components/ui/FeedbackToast';
import { SupportMessageTranscript } from '@/components/messaging/SupportMessageTranscript';
import { requirePortalAccess } from '@/lib/auth/portalAccess';
import { getCustomerPortalContext } from '@/lib/customer/customerContext';
import { supportMessageSenderLabel } from '@/lib/messaging/supportMessageAuthor';
import { loadCustomerSupportThreadDetail } from '@/lib/tenant/loadSupportThreadDetail';
import { createAdminClient } from '@/lib/supabase/server';
import { replyToCustomerSupportThreadAction } from '../actions';
import styles from '../messages.module.scss';

export const dynamic = 'force-dynamic';

interface PageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function firstParam(value: string | string[] | undefined): string | undefined {
  if (!value) return undefined;
  return Array.isArray(value) ? value[0] : value;
}

function errorMessage(code: string | undefined): string | null {
  switch (code) {
    case 'empty':
      return 'Enter a message before sending.';
    case 'closed':
      return 'This conversation is closed. Start a new message if you need more help.';
    case 'send':
      return 'Could not send your message. Try again.';
    default:
      return null;
  }
}

export default async function CustomerMessageThreadPage({ params, searchParams }: PageProps) {
  const { id } = await params;
  const sp = await searchParams;
  const auth = await requirePortalAccess('customer', `/messages/${id}`);
  const ctx = await getCustomerPortalContext(auth.user.id);
  if (!ctx) redirect('/access-denied?reason=no_customer_profile');

  const admin = createAdminClient();
  const thread = await loadCustomerSupportThreadDetail(admin, id, ctx.customerIds);
  if (!thread) notFound();
  const { data: tenantTz } = await admin
    .from('tenants')
    .select('timezone')
    .eq('id', thread.tenant_id)
    .maybeSingle();
  const tenantTimezone = tenantTz?.timezone ?? 'America/New_York';

  const error = errorMessage(firstParam(sp.error));
  const isOpen = thread.status === 'open';

  const transcript = thread.messages.map((message) => ({
    id: message.id,
    body: message.body,
    created_at: message.created_at,
    is_from_customer: message.is_from_customer,
    senderLabel: supportMessageSenderLabel({
      isFromCustomer: message.is_from_customer,
      authorDisplayName: message.author_display_name,
      authorUserId: message.author_user_id,
      customerSide: true,
      currentUserId: auth.user.id,
      customerName: thread.customerName,
      tenantName: thread.tenantName,
    }),
  }));

  return (
    <div className={styles.threadPage} data-fill-viewport="">
      <div className={styles.threadHeader}>
        <Link href="/messages" className={styles.backLink}>
          ← All messages
        </Link>
        <div>
          <h1 className={styles.threadTitle}>{thread.subject}</h1>
          <p className={styles.muted}>{thread.tenantName}</p>
        </div>
      </div>

      <FeedbackToasts messages={[error ? { title: error, variant: 'danger' } : null]} />

      <div className={styles.threadPanel}>
        {isOpen ? (
          <SupportMessageReplyComposer
            messages={transcript}
            customerSide
            isFromCustomer
            senderLabel="You"
            action={replyToCustomerSupportThreadAction}
            hiddenFields={{ thread_id: thread.id }}
            formClassName={styles.replyForm}
            textareaClassName={styles.textarea}
            rowClassName={styles.replyActions}
            textareaId="customer_reply_body"
            label="Reply"
            placeholder="Write a reply…"
            submitLabel="Send"
            hideSendHintOnNarrow
            timeZone={tenantTimezone}
          />
        ) : (
          <>
            <SupportMessageTranscript
              messages={transcript}
              customerSide
              timeZone={tenantTimezone}
            />
            <p className={styles.closedNote}>
              This conversation is closed. <Link href="/messages">Start a new message</Link> if you
              need more help.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
