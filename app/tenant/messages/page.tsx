import Link from 'next/link';
import { ChevronLeft, Inbox, MessageSquare } from 'lucide-react';
import { getAuthContext } from '@/lib/auth/session';
import { getPortalContext } from '@/lib/portal';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { loadSupportAuthorDisplayName } from '@/lib/messaging/supportMessageAuthor';
import { SupportPushToggle } from '@/components/messaging/SupportPushToggle';
import { isTenantOfficePushRole } from '@/lib/messaging/supportPushAccess';
import { Button } from '@/components/ui/Button';
import { FeedbackToasts } from '@/components/ui/FeedbackToast';
import { resolveTenantSmsCommunicationAllowed } from '@/lib/billing/smsCredits';
import { createAdminClient, createTenantPortalDbClient } from '@/lib/supabase/server';
import {
  loadSmsConversationPage,
  markSmsConversationRead,
  parseSmsConversationId,
} from '@/lib/sms/loadSmsConversations';
import { loadOfficeComposeCustomers } from '@/lib/tenant/loadOfficeComposeCustomers';
import { loadUnifiedOfficeInbox } from '@/lib/tenant/loadUnifiedOfficeInbox';
import type { SupportInboxFilter } from '@/lib/tenant/loadTenantSupportInbox';
import { loadTenantSupportThreadDetail } from '@/lib/tenant/loadSupportThreadDetail';
import { canReplyToSupportThreads } from '@/lib/tenant/supportMessagingAccess';
import { resolveMembershipPermissions } from '@/lib/tenant/resolveMembershipPermissions';
import { TenantSupportThreadList } from './TenantSupportThreadList';
import { TenantSupportConversation } from './TenantSupportConversation';
import { TenantSmsConversation } from './TenantSmsConversation';
import { TenantNewMessageForm } from './TenantNewMessageForm';
import styles from './support-messages.module.scss';

export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function firstParam(value: string | string[] | undefined): string | undefined {
  if (!value) return undefined;
  return Array.isArray(value) ? value[0] : value;
}

function parseFilter(raw: string | undefined): SupportInboxFilter {
  if (raw === 'closed' || raw === 'all') return raw;
  return 'open';
}

function errorMessage(code: string | undefined): string | null {
  switch (code) {
    case 'empty':
      return 'Enter a message before sending.';
    case 'readonly':
      return 'Your role can view conversations but not reply.';
    case 'closed':
      return 'This conversation is closed.';
    case 'send':
      return 'Could not send your reply. Try again.';
    case 'close':
      return 'Could not close this conversation.';
    case 'reopen':
      return 'Could not reopen this conversation.';
    case 'missing':
      return 'That conversation could not be found.';
    default:
      return null;
  }
}

function buildReturnTo(params: {
  threadId: string | null;
  conversationId: string | null;
  filter: SupportInboxFilter;
  customerId: string | null;
}): string {
  const search = new URLSearchParams({ filter: params.filter });
  if (params.threadId) search.set('thread', params.threadId);
  if (params.conversationId) search.set('conversation', params.conversationId);
  if (params.customerId) search.set('customer', params.customerId);
  return `/messages?${search.toString()}`;
}

function composeHref(customerId: string | null, filter: SupportInboxFilter): string {
  const search = new URLSearchParams({ compose: '1', filter });
  if (customerId) search.set('customer', customerId);
  return `/messages?${search.toString()}`;
}

export default async function TenantMessagesPage({ searchParams }: PageProps) {
  const sp = await searchParams;
  const { tenantSlug } = await getPortalContext();
  const membership = await requireTenantPortalAccess(tenantSlug, '/messages');

  const filter = parseFilter(firstParam(sp.filter));
  const threadIdRaw = firstParam(sp.thread)?.trim() ?? null;
  const threadId = threadIdRaw && UUID_RE.test(threadIdRaw) ? threadIdRaw : null;
  const conversationId = parseSmsConversationId(firstParam(sp.conversation));
  const customerIdRaw = firstParam(sp.customer)?.trim() ?? null;
  const customerId = customerIdRaw && UUID_RE.test(customerIdRaw) ? customerIdRaw : null;
  const composing = firstParam(sp.compose) === '1';
  const error = errorMessage(firstParam(sp.error));

  const supabase = createTenantPortalDbClient();
  const admin = createAdminClient();
  const permissions = await resolveMembershipPermissions(admin, membership);
  const canReply = canReplyToSupportThreads(permissions);
  const [{ data: tenantRow }, threads] = await Promise.all([
    supabase.from('tenants').select('timezone').eq('id', membership.tenantId).maybeSingle(),
    loadUnifiedOfficeInbox(admin, membership.tenantId, {
      filter,
      customerId,
    }),
  ]);
  const tenantTimezone = tenantRow?.timezone ?? 'America/New_York';

  const selectedConversation =
    conversationId && threads.some((row) => row.channel === 'text' && row.id === conversationId)
      ? conversationId
      : null;
  const selectedThread =
    !selectedConversation &&
    threadId &&
    (threads.some((row) => row.channel === 'portal' && row.id === threadId) || threads.length === 0)
      ? threadId
      : !selectedConversation && !composing
        ? (threads.find((row) => row.channel === 'portal')?.id ?? null)
        : null;
  const fallbackConversation =
    !selectedConversation && !selectedThread && !composing
      ? (threads.find((row) => row.channel === 'text')?.id ?? null)
      : selectedConversation;

  const auth = await getAuthContext();
  const replyAuthorName = auth?.user.id
    ? ((await loadSupportAuthorDisplayName(supabase, auth.user.id)) ?? 'Team member')
    : 'Team member';

  const threadDetail = selectedThread
    ? await loadTenantSupportThreadDetail(supabase, membership.tenantId, selectedThread)
    : null;
  const { data: portalRequest } = effectiveThreadId
    ? await supabase
        .from('customer_portal_requests')
        .select('status')
        .eq('thread_id', effectiveThreadId)
        .eq('tenant_id', membership.tenantId)
        .maybeSingle()
    : { data: null };

  const smsPage = fallbackConversation
    ? await loadSmsConversationPage(admin, membership.tenantId, fallbackConversation)
    : null;
  if (smsPage?.thread) {
    await markSmsConversationRead(admin, membership.tenantId, smsPage.thread.id);
  }
  const smsAllowed = fallbackConversation
    ? await resolveTenantSmsCommunicationAllowed(admin, membership.tenantId)
    : false;

  const composeCustomers =
    composing && canReply ? await loadOfficeComposeCustomers(admin, membership.tenantId) : [];

  const returnTo = buildReturnTo({
    threadId: selectedThread,
    conversationId: fallbackConversation,
    filter,
    customerId,
  });
  const conversationOpen = Boolean(threadId || conversationId || composing);

  return (
    <div className={styles.page} data-fill-viewport="">
      <header className={styles.compactHeader}>
        <div className={styles.headerIdentity}>
          <span className={styles.headerMark} aria-hidden>
            <MessageSquare size={18} strokeWidth={1.75} />
          </span>
          <div>
            <h1 className={styles.compactTitle}>Messages</h1>
            <p className={styles.compactHint}>
              Portal conversations and texts in one inbox.{' '}
              <Link href="/messages/texts">Text messages</Link>
            </p>
          </div>
        </div>
        <div className={styles.headerActions}>
          {canReply ? (
            <Button as={Link} href={composeHref(customerId, filter)} size="sm">
              New message
            </Button>
          ) : null}
          {customerId ? (
            <Button
              as={Link}
              href={`/customers/${customerId}`}
              variant="secondary"
              size="sm"
              iconLeft={<ChevronLeft size={16} aria-hidden />}
            >
              Customer profile
            </Button>
          ) : null}
        </div>
      </header>

      {isTenantOfficePushRole(membership.role) ? (
        <SupportPushToggle description="Hear about new customer messages when this tab is closed." />
      ) : null}

      <FeedbackToasts messages={[error ? { title: error, variant: 'danger' } : null]} />

      <div className={styles.workspace}>
        <div className={conversationOpen ? styles.listPaneWrapHidden : styles.listPaneWrap}>
          <TenantSupportThreadList
            threads={threads}
            selectedThreadId={selectedThread}
            selectedConversationId={fallbackConversation}
            filter={filter}
            customerId={customerId}
            tenantTimezone={tenantTimezone}
          />
        </div>

        <div
          className={!conversationOpen ? styles.conversationWrapHidden : styles.conversationWrap}
        >
          {composing && canReply ? (
            <section className={styles.conversationPane} aria-label="New message">
              <header className={styles.conversationHeader}>
                <div className={styles.conversationTitleBlock}>
                  <Link
                    href={buildReturnTo({
                      threadId: null,
                      conversationId: null,
                      filter,
                      customerId,
                    })}
                    className={styles.backLink}
                  >
                    <ChevronLeft size={16} aria-hidden />
                    Conversations
                  </Link>
                  <h2 className={styles.conversationTitle}>New message</h2>
                  <p className={styles.conversationSub}>
                    Pick a customer, write the message, and send. Portal and email are the default.
                  </p>
                </div>
              </header>
              <TenantNewMessageForm
                tenantSlug={membership.tenantSlug}
                customers={composeCustomers}
                defaultCustomerId={customerId}
                filter={filter}
              />
            </section>
          ) : threadDetail ? (
            <TenantSupportConversation
              thread={threadDetail}
              tenantSlug={membership.tenantSlug}
              role={membership.role}
              returnTo={returnTo}
              replyAuthorName={replyAuthorName}
              requestStatus={
                portalRequest?.status === 'new' ||
                portalRequest?.status === 'handled' ||
                portalRequest?.status === 'declined'
                  ? portalRequest.status
                  : null
              }
              tenantTimezone={tenantTimezone}
            />
          ) : smsPage?.thread && fallbackConversation ? (
            <TenantSmsConversation
              thread={smsPage.thread}
              tenantSlug={membership.tenantSlug}
              canReply={canReply}
              smsAllowed={smsAllowed}
              returnTo={`/messages?filter=${filter}${customerId ? `&customer=${customerId}` : ''}`}
            />
          ) : (
            <div className={styles.conversationPane}>
              <div className={styles.conversationEmpty}>
                <span className={styles.emptyMark} aria-hidden>
                  <Inbox size={26} strokeWidth={1.75} />
                </span>
                <h2 className={styles.emptyTitle}>
                  {threads.length === 0
                    ? filter === 'closed'
                      ? 'No closed conversations'
                      : filter === 'all'
                        ? 'No conversations yet'
                        : 'No open conversations'
                    : 'Select a conversation'}
                </h2>
                <p className={styles.emptyBody}>
                  {threads.length === 0
                    ? filter === 'closed'
                      ? 'Conversations you close are kept here, ready to reopen if a customer writes again.'
                      : 'Start a message to a customer, or wait for them to write from the portal or by text.'
                    : 'Choose a conversation from the list to read it and send a reply.'}
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
