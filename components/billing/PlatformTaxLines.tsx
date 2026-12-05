import { platformPriceLines } from '@/lib/billing/platformTaxLines';
import styles from './PlatformTaxLines.module.scss';

/**
 * Subtotal and tax as separate lines. Uses spans so it can sit inside a plan `<label>`.
 */
export function PlatformTaxLines({
  subtotal,
  automaticTax,
}: {
  subtotal: string;
  automaticTax: boolean;
}) {
  const items = platformPriceLines(subtotal, automaticTax);
  if (items.length === 0) return null;
  return (
    <span className={styles.wrap}>
      {items.map((item) => (
        <span key={item.key} className={styles.line}>
          <span>{item.key}</span>
          <span className={styles.value}>{item.value}</span>
        </span>
      ))}
    </span>
  );
}
