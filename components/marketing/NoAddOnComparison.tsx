import { Check, Minus } from 'lucide-react';
import {
  buildNoAddOnComparison,
  comparisonCellKind,
  COMPETITOR_PRICING_AS_OF,
  HOUSECALL_PRO_PRICING_URL,
  JOBBER_PRICING_URL,
} from '@/lib/marketing/noAddOnComparison';
import styles from './NoAddOnComparison.module.scss';

const COLUMNS = [
  { key: 'cleanScheduler', label: 'Clean Scheduler' },
  { key: 'jobber', label: 'Jobber' },
  { key: 'housecallPro', label: 'Housecall Pro' },
] as const;

function ComparisonValue({ value }: { value: string }) {
  const kind = comparisonCellKind(value);
  if (kind === 'detail') return <span>{value}</span>;

  const Icon = kind === 'included' ? Check : Minus;
  return (
    <span className={styles.marked}>
      <Icon aria-hidden size={18} className={kind === 'included' ? styles.check : styles.dash} />
      {kind === 'included' ? <span className={styles.srOnly}>Included: </span> : null}
      <span>{value}</span>
    </span>
  );
}

export function NoAddOnComparison() {
  const rows = buildNoAddOnComparison();

  return (
    <div className={styles.wrap}>
      <p className={styles.mobileAsOf}>Competitor figures as of {COMPETITOR_PRICING_AS_OF}.</p>
      <ul className={styles.cards}>
        {rows.map((entry) => (
          <li key={entry.feature} className={styles.card}>
            <h3 className={styles.cardTitle}>{entry.feature}</h3>
            <dl className={styles.cardList}>
              {COLUMNS.map((column) => (
                <div key={column.key}>
                  <dt>{column.label}</dt>
                  <dd>
                    <ComparisonValue value={entry[column.key]} />
                  </dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <caption className={styles.caption}>
            Clean Scheduler, Jobber, and Housecall Pro. Competitor figures as of{' '}
            {COMPETITOR_PRICING_AS_OF}.
          </caption>
          <thead>
            <tr>
              <th scope="col">Feature</th>
              <th scope="col">Clean Scheduler</th>
              <th scope="col">
                Jobber
                <span className={styles.asOf}>As of {COMPETITOR_PRICING_AS_OF}</span>
              </th>
              <th scope="col">
                Housecall Pro
                <span className={styles.asOf}>As of {COMPETITOR_PRICING_AS_OF}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((entry) => (
              <tr key={entry.feature}>
                <th scope="row">{entry.feature}</th>
                <td>
                  <ComparisonValue value={entry.cleanScheduler} />
                </td>
                <td>
                  <ComparisonValue value={entry.jobber} />
                </td>
                <td>
                  <ComparisonValue value={entry.housecallPro} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className={styles.sources}>
        Sources:{' '}
        <a href={JOBBER_PRICING_URL} rel="noopener noreferrer">
          Jobber pricing
        </a>
        {' · '}
        <a href={HOUSECALL_PRO_PRICING_URL} rel="noopener noreferrer">
          Housecall Pro pricing
        </a>
      </p>
    </div>
  );
}
