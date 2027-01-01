import { forwardRef } from 'react';
import { formatDateTimeInTimeZone } from '@/lib/datetime/formatInTimeZone';
import styles from './supportMessageTranscript.module.scss';

export type SupportMessageTranscriptItem = {
  id: string;
  body: string;
  created_at: string;
  is_from_customer: boolean;
  senderLabel: string;
};

export const SupportMessageTranscript = forwardRef<
  HTMLDivElement,
  {
    messages: SupportMessageTranscriptItem[];
    customerSide?: boolean;
    timeZone?: string | null;
  }
>(function SupportMessageTranscript({ messages, customerSide = false, timeZone }, ref) {
  return (
    <div ref={ref} className={styles.transcript} role="log" aria-live="polite">
      {messages.length === 0 ? <p className={styles.empty}>No messages yet.</p> : null}
      {messages.map((message) => {
        const fromCustomer = message.is_from_customer;
        const outgoing = customerSide ? fromCustomer : !fromCustomer;
        return (
          <article
            key={message.id}
            className={`${styles.message} ${outgoing ? styles.outgoing : styles.incoming}`}
          >
            <header className={styles.messageMeta}>
              <span className={styles.sender}>{message.senderLabel}</span>
              <time className={styles.time} dateTime={message.created_at}>
                {formatDateTimeInTimeZone(message.created_at, timeZone, {
                  month: 'short',
                  day: 'numeric',
                  hour: 'numeric',
                  minute: '2-digit',
                })}
              </time>
            </header>
            <p className={styles.body}>{message.body}</p>
          </article>
        );
      })}
    </div>
  );
});
