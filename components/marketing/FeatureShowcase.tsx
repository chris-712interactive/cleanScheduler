import { Check } from 'lucide-react';
import { Container } from '@/components/layout/Container';
import { ProductScreenshot } from '@/components/marketing/ProductScreenshot';
import { SmsPreview } from '@/components/marketing/SmsPreview';
import {
  marketingFeatureBulletText,
  type MarketingFeatureShowcase,
} from '@/lib/marketing/homepageContent';
import styles from './FeatureShowcase.module.scss';

export interface FeatureShowcaseProps {
  feature: MarketingFeatureShowcase;
  reverse?: boolean;
  surface?: boolean;
}

export function FeatureShowcase({
  feature,
  reverse = false,
  surface = false,
}: FeatureShowcaseProps) {
  return (
    <section
      className={styles.section}
      id={feature.id}
      data-reverse={reverse || undefined}
      data-surface={surface || undefined}
    >
      <Container size="lg">
        <div className={styles.grid}>
          <div className={styles.copy}>
            <span className={styles.eyebrow}>{feature.eyebrow}</span>
            <h2 className={styles.title}>{feature.title}</h2>
            <p className={styles.description}>{feature.description}</p>
            <ul className={styles.bullets}>
              {feature.bullets.map((bullet) => {
                const text = marketingFeatureBulletText(bullet);
                const tierLabel = typeof bullet === 'string' ? null : bullet.tierLabel;
                return (
                  <li key={text}>
                    <Check size={18} aria-hidden className={styles.checkIcon} />
                    <span className={styles.bulletText}>
                      {text}
                      {tierLabel ? (
                        <span className={styles.inlineTierBadge}>{tierLabel}</span>
                      ) : null}
                    </span>
                  </li>
                );
              })}
            </ul>
            {feature.tierBadge ? (
              <p className={styles.tierBadge}>{feature.tierBadge.label}</p>
            ) : null}
          </div>
          {feature.visual === 'sms' ? (
            <SmsPreview alt={feature.imageAlt} />
          ) : feature.imageSrc ? (
            <ProductScreenshot src={feature.imageSrc} alt={feature.imageAlt} />
          ) : null}
        </div>
      </Container>
    </section>
  );
}
