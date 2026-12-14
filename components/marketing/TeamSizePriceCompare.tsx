'use client';

import { useState, type CSSProperties } from 'react';
import Link from 'next/link';
import { competitorListPriceCheckedOnLabel } from '@/lib/marketing/competitorListPrices';
import {
  TEAM_SIZE_SLIDER,
  teamSizePriceColumns,
  teamSizePriceLabel,
  teamSizePriceSpoken,
  type TeamSizePriceColumn,
} from '@/lib/marketing/teamSizeMonthlyPrice';
import styles from './TeamSizePriceCompare.module.scss';

const checkedOnLabel = competitorListPriceCheckedOnLabel();

function QuoteLines({ column }: { column: TeamSizePriceColumn }) {
  const { quote } = column;
  return (
    <>
      <span className={styles.amount}>{teamSizePriceLabel(quote)}</span>
      {quote.status === 'priced' ? (
        <span className={styles.plan}>
          {quote.planName}. {quote.basis}.
        </span>
      ) : (
        <span className={styles.plan}>{quote.detail}</span>
      )}
    </>
  );
}

export function TeamSizePriceCompare() {
  const [cleaners, setCleaners] = useState<number>(TEAM_SIZE_SLIDER.defaultCleaners);
  const columns = teamSizePriceColumns(cleaners);
  const scale = {
    '--min': TEAM_SIZE_SLIDER.minCleaners,
    '--max': TEAM_SIZE_SLIDER.maxCleaners,
  } as CSSProperties;

  return (
    <div className={styles.wrap}>
      <div className={styles.control}>
        <div className={styles.controlHead}>
          <label htmlFor="team-size">Team size</label>
          <output htmlFor="team-size" className={styles.readout}>
            {cleaners} cleaners
          </output>
        </div>
        <div className={styles.slider} style={scale}>
          <input
            id="team-size"
            className={styles.range}
            type="range"
            min={TEAM_SIZE_SLIDER.minCleaners}
            max={TEAM_SIZE_SLIDER.maxCleaners}
            step={1}
            value={cleaners}
            aria-valuetext={`${cleaners} cleaners`}
            aria-describedby="team-size-price-note"
            onChange={(event) => setCleaners(Number(event.target.value))}
          />
          <div className={styles.marks} aria-hidden="true">
            {TEAM_SIZE_SLIDER.markedCleaners.map((mark) => (
              <span
                key={mark}
                className={styles.mark}
                data-current={cleaners === mark ? 'true' : 'false'}
                style={{ '--mark': mark } as CSSProperties}
              >
                {mark}
              </span>
            ))}
          </div>
        </div>
      </div>

      <p className={styles.srOnly} aria-live="polite">
        {columns.map((column) => teamSizePriceSpoken(column)).join(' ')}
      </p>

      <ul className={styles.cards}>
        {columns.map((column) => (
          <li key={column.id} className={styles.card} data-vendor={column.id}>
            <h3 className={styles.vendor}>{column.name}</h3>
            <QuoteLines column={column} />
          </li>
        ))}
      </ul>

      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <caption className={styles.srOnly}>
            Estimated monthly price for {cleaners} cleaners
          </caption>
          <thead>
            <tr>
              <th scope="col">Vendor</th>
              <th scope="col">Monthly price</th>
              <th scope="col">Plan</th>
            </tr>
          </thead>
          <tbody>
            {columns.map((column) => (
              <tr key={column.id} data-vendor={column.id}>
                <th scope="row">{column.name}</th>
                <td>{teamSizePriceLabel(column.quote)}</td>
                <td>
                  {column.quote.status === 'priced'
                    ? `${column.quote.planName}. ${column.quote.basis}.`
                    : column.quote.detail}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p id="team-size-price-note" className={styles.footnote}>
        Prices are list prices for monthly billing as of {checkedOnLabel}, before taxes and add-ons.
        Clean Scheduler is the cheapest plan whose field seats cover that many cleaners. Competitor
        prices use published user tiers, counting each cleaner as one user. ZenMaid Starter is
        capped at 40 appointments a month. <Link href="/pricing">Clean Scheduler pricing</Link>
        {columns
          .filter((column) => column.id !== 'cleanScheduler')
          .map((column) => (
            <span key={column.id}>
              {' · '}
              <a href={column.sourceUrl} rel="noopener noreferrer">
                {column.name} pricing
              </a>
            </span>
          ))}
        .
      </p>
    </div>
  );
}
