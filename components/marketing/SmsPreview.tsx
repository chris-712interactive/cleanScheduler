import styles from './SmsPreview.module.scss';

/** Preview copy matches `renderSmsBodyFromPayload` in `lib/sms/sentTemplateConfig.ts`. */
const PREVIEW_MESSAGES = [
  {
    label: 'Visit reminder',
    body: 'Your cleaning company: Reminder — "Standard clean" is scheduled for Tue, Mar 10, 9:00 AM.',
  },
  {
    label: 'Quote sent',
    body: 'Your cleaning company: New quote "Spring clean". View & respond: my.cleanscheduler.com/quotes',
  },
  {
    label: 'Invoice overdue',
    body: 'Your cleaning company: Invoice "March invoice" ($120.00) is overdue. Pay: my.cleanscheduler.com/pay',
  },
] as const;

export function SmsPreview({ alt }: { alt: string }) {
  return (
    <figure className={styles.frame} aria-label={alt}>
      <figcaption className={styles.caption}>Pro customer texts</figcaption>
      <ul className={styles.thread}>
        {PREVIEW_MESSAGES.map((message) => (
          <li key={message.label} className={styles.bubble}>
            <p className={styles.label}>{message.label}</p>
            <p className={styles.body}>{message.body}</p>
          </li>
        ))}
      </ul>
    </figure>
  );
}
