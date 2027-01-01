import Link from 'next/link';
import { Search } from 'lucide-react';
import styles from './invoices.module.scss';

export function InvoiceListSearchForm({ q, status }: { q: string; status: string | null }) {
  return (
    <form method="get" className={styles.searchRow} role="search" aria-label="Search invoices">
      <label className={styles.searchLabel} htmlFor="invoice_list_q">
        Search invoices
      </label>
      <div className={styles.searchField}>
        <Search size={18} className={styles.searchIcon} aria-hidden />
        <input
          id="invoice_list_q"
          name="q"
          type="search"
          className={styles.searchInput}
          placeholder="Invoice number, customer, or address…"
          defaultValue={q}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
        />
      </div>
      <label className={styles.searchLabel} htmlFor="invoice_list_status">
        Status
      </label>
      <select
        id="invoice_list_status"
        name="status"
        className={styles.searchInput}
        defaultValue={status ?? ''}
      >
        <option value="">All statuses</option>
        <option value="draft">Draft</option>
        <option value="open">Open</option>
        <option value="paid">Paid</option>
        <option value="void">Void</option>
      </select>
      <button type="submit" className={styles.searchClear}>
        Filter
      </button>
      {q || status ? (
        <Link href="/billing/invoices" className={styles.searchClear}>
          Clear
        </Link>
      ) : null}
    </form>
  );
}
