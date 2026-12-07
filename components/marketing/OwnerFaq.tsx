import type { MarketingFaqItem } from '@/lib/marketing/homepageContent';
import styles from '@/components/marketing/help/help.module.scss';

export function OwnerFaq({ items }: { items: MarketingFaqItem[] }) {
  return (
    <section className={styles.section} aria-labelledby="owner-faq-heading">
      <h2 id="owner-faq-heading">Questions from cleaning company owners</h2>
      <p className={styles.faqAnswer}>
        Scheduling recurring cleans, cancellations, payments, crews, the customer portal, and
        pricing.
      </p>
      <div className={styles.faqList}>
        {items.map((item) => (
          <article key={item.question} className={styles.faqItem}>
            <h3>{item.question}</h3>
            <p className={styles.faqAnswer}>{item.answer}</p>
          </article>
        ))}
      </div>
    </section>
  );
}
