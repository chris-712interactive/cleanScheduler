import Link from 'next/link';
import { MessageSquare } from 'lucide-react';
import { FeatureUpgradePanel } from '@/components/billing/FeatureUpgradePanel';
import { PageHeader } from '@/components/portal/PageHeader';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { resolveTenantSmsCommunicationAllowed } from '@/lib/billing/smsCredits';
import { getPortalContext } from '@/lib/portal';
import {
  loadSmsConversationPage,
  markSmsConversationRead,
  parseSmsConversationId,
} from '@/lib/sms/loadSmsConversations';
import { createAdminClient } from '@/lib/supabase/server';
import { canReplyToSupportThreads } from '@/lib/tenant/supportMessagingAccess';
import {
  hasPermission,
  resolveMembershipPermissions,
} from '@/lib/tenant/resolveMembershipPermissions';
import { SmsCustomerPicker, SmsInboundNumberForm, SmsReplyBox } from './SmsConversationForms';
import styles from './texts.module.scss';

export const dynamic = 'force-dynamic';

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function firstParam(value: string | string[] | undefined): string | undefined {
  if (!value) return undefined;
  return Array.isArray(value) ? value[0] : value;
}

export default async function TenantSmsTextsPage({ searchParams }: PageProps) {
  const sp = await searchParams;
  const { tenantSlug } = await getPortalContext();
  const membership = await requireTenantPortalAccess(tenantSlug, '/messages/texts');
  const admin = createAdminClient();
  const permissions = await resolveMembershipPermissions(admin, membership);
  if (!hasPermission(permissions, 'messages.view')) {
    return (
      <PageHeader
        title="Text messages"
        description="You do not have access to customer texts for this workspace."
      />
    );
  }

  const canReply = canReplyToSupportThreads(permissions);
  const smsAllowed = await resolveTenantSmsCommunicationAllowed(admin, membership.tenantId);
  const conversationId = parseSmsConversationId(firstParam(sp.conversation));
  const page = await loadSmsConversationPage(admin, membership.tenantId, conversationId);

  if (page.thread) {
    await markSmsConversationRead(admin, membership.tenantId, page.thread.id);
  }

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <span className={styles.mark} aria-hidden>
          <MessageSquare size={18} strokeWidth={1.75} />
        </span>
        <div>
          <h1 className={styles.title}>Text messages</h1>
          <p className={styles.hint}>
            Replies customers send to your text number.{' '}
            <Link href="/messages">Portal messages</Link>
          </p>
        </div>
      </header>

      <SmsInboundNumberForm
        tenantSlug={membership.tenantSlug}
        currentNumber={page.inboundNumber}
        canEdit={canReply}
      />

      {!smsAllowed ? (
        <FeatureUpgradePanel
          title="Upgrade to unlock text notifications"
          description="Pro includes customer text alerts and replies from this inbox. Your plan can still show texts that already arrived."
        />
      ) : null}

      <div className={styles.workspace}>
        <ul className={styles.list} aria-label="Text conversations">
          {page.conversations.length === 0 ? (
            <li className={styles.empty}>No text conversations yet.</li>
          ) : (
            page.conversations.map((item) => {
              const selected = item.id === page.thread?.id;
              return (
                <li key={item.id}>
                  <Link
                    href={item.href}
                    className={selected ? styles.threadLinkSelected : styles.threadLink}
                    aria-current={selected ? 'true' : undefined}
                  >
                    <span className={styles.threadTitle}>{item.title}</span>
                    {item.unreadCount > 0 ? (
                      <span className={styles.unread}>{item.unreadCount} unread</span>
                    ) : null}
                    <span className={styles.preview}>{item.preview}</span>
                  </Link>
                </li>
              );
            })
          )}
        </ul>

        <section className={styles.thread} aria-label="Text thread">
          {page.thread ? (
            <>
              <header className={styles.threadHeader}>
                <h2 className={styles.threadHeading}>{page.thread.title}</h2>
                <p className={styles.threadPhone}>{page.thread.contactPhone}</p>
                {page.thread.customerId ? (
                  <Link href={`/customers/${page.thread.customerId}`}>Customer profile</Link>
                ) : page.thread.choices.length >= 2 ? (
                  <p className={styles.unmatched}>More than one customer has this number.</p>
                ) : (
                  <p className={styles.unmatched}>No customer matched this number.</p>
                )}
              </header>
              <ol className={styles.entries}>
                {page.thread.entries.map((entry) => (
                  <li
                    key={entry.id}
                    className={entry.direction === 'inbound' ? styles.inbound : styles.outbound}
                  >
                    <p className={styles.body}>{entry.body}</p>
                    <p className={styles.meta}>
                      <time>{entry.atLabel}</time>
                      <span>{entry.statusLabel}</span>
                    </p>
                  </li>
                ))}
              </ol>
              {page.thread.choices.length >= 2 && canReply ? (
                <SmsCustomerPicker
                  tenantSlug={membership.tenantSlug}
                  conversationId={page.thread.id}
                  choices={page.thread.choices}
                />
              ) : null}
              {canReply && smsAllowed ? (
                <SmsReplyBox
                  tenantSlug={membership.tenantSlug}
                  conversationId={page.thread.id}
                  disabled={false}
                />
              ) : canReply ? null : (
                <p className={styles.readonly}>Your role can view conversations but not reply.</p>
              )}
            </>
          ) : (
            <p className={styles.empty}>Select a conversation to read it.</p>
          )}
        </section>
      </div>
    </div>
  );
}
