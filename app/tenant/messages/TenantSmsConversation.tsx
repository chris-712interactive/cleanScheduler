import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import type { SmsThread } from '@/lib/sms/loadSmsConversations';
import { SmsCustomerPicker, SmsReplyBox } from './texts/SmsConversationForms';
import styles from './support-messages.module.scss';
import textStyles from './texts/texts.module.scss';

export function TenantSmsConversation({
  thread,
  tenantSlug,
  canReply,
  smsAllowed,
  returnTo,
}: {
  thread: SmsThread;
  tenantSlug: string;
  canReply: boolean;
  smsAllowed: boolean;
  returnTo: string;
}) {
  return (
    <section className={styles.conversationPane} aria-label="Text conversation">
      <header className={styles.conversationHeader}>
        <div className={styles.conversationTitleBlock}>
          <Link href={returnTo} className={styles.backLink}>
            <ChevronLeft size={16} aria-hidden />
            Conversations
          </Link>
          <div className={styles.titleLine}>
            <h2 className={styles.conversationTitle}>{thread.title}</h2>
            <span className={styles.channelBadge}>Text</span>
          </div>
          <p className={styles.conversationSub}>
            {thread.customerId ? (
              <Link href={`/customers/${thread.customerId}`}>{thread.contactPhone}</Link>
            ) : (
              thread.contactPhone
            )}
          </p>
        </div>
      </header>

      <ol className={`${textStyles.entries} ${styles.smsTranscript}`}>
        {thread.entries.map((entry) => (
          <li
            key={entry.id}
            className={entry.direction === 'inbound' ? textStyles.inbound : textStyles.outbound}
          >
            <p className={textStyles.body}>{entry.body}</p>
            <p className={textStyles.meta}>
              <time>{entry.atLabel}</time>
              <span>{entry.statusLabel}</span>
            </p>
          </li>
        ))}
      </ol>

      {thread.choices.length >= 2 && canReply ? (
        <SmsCustomerPicker
          tenantSlug={tenantSlug}
          conversationId={thread.id}
          choices={thread.choices}
        />
      ) : null}

      {canReply && smsAllowed ? (
        <SmsReplyBox tenantSlug={tenantSlug} conversationId={thread.id} disabled={false} />
      ) : canReply ? (
        <p className={styles.composerReadonly}>
          Text replies are available on Pro with an active subscription.
        </p>
      ) : (
        <p className={styles.composerReadonly}>Your role can view conversations but not reply.</p>
      )}
    </section>
  );
}
