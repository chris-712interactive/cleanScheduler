import Link from 'next/link';
import { redirect } from 'next/navigation';
import { PageHeader } from '@/components/portal/PageHeader';
import { hasMinimumTenantRole } from '@/lib/auth/tenantRoleAccess';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { formatUsdFromCents } from '@/lib/format/money';
import { getPortalContext } from '@/lib/portal';
import { loadQualityProfitReport } from '@/lib/reports/loadQualityProfitReport';
import {
  formatCloseRate,
  formatRatingAverage,
  type QualityReport,
} from '@/lib/reports/qualityProfitReport';
import { parseReportDateRange, resolveQualityDateRange } from '@/lib/reports/parseReportDateRange';
import type { QualityBreakdownRow } from '@/lib/reports/qualityProfitReport';
import { createAdminClient } from '@/lib/supabase/server';
import type { TenantRole } from '@/lib/auth/types';
import { ReportDateRangeForm } from '../ReportDateRangeForm';
import styles from '../reports.module.scss';

export const dynamic = 'force-dynamic';

function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function QualityProfitPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string | string[]; to?: string | string[] }>;
}) {
  const { tenantSlug } = await getPortalContext();
  const membership = await requireTenantPortalAccess(tenantSlug, '/reports/quality');
  if (!hasMinimumTenantRole(membership.role as TenantRole, 'admin')) {
    redirect('/reports');
  }

  const sp = await searchParams;
  const resolved = resolveQualityDateRange(firstParam(sp.from), firstParam(sp.to));
  const range = parseReportDateRange(resolved.from, resolved.to);
  const loaded = resolved.error
    ? null
    : await loadQualityProfitReport(
        createAdminClient(),
        membership.tenantId,
        range.fromIso,
        range.toIso,
      );
  const loadError = resolved.error ?? (loaded && !loaded.ok ? loaded.error : null);
  const report = loaded && loaded.ok ? loaded.report : null;

  return (
    <>
      <PageHeader
        title="Quality and profit"
        titleHint="Revenue, quote close rate, complaints, re-cleans, refunds, and client ratings for the dates you choose. Owners and admins only."
        actions={
          <Link href="/reports" className={styles.clearDates}>
            All reports
          </Link>
        }
      />
      <ReportDateRangeForm
        slug="quality"
        from={loadError && resolved.error ? resolved.from : range.fromInput}
        to={loadError && resolved.error ? resolved.to : range.toInput}
        showRange
      />
      {loadError ? (
        <p role="alert">{loadError}</p>
      ) : report ? (
        <QualityReportBody report={report} />
      ) : null}
    </>
  );
}

function QualityReportBody({ report }: { report: QualityReport }) {
  return (
    <>
      <section aria-label="Quality summary" className={styles.tablePanel}>
        <table className={styles.directoryTable}>
          <tbody>
            <tr>
              <th scope="row">Revenue</th>
              <td>{formatUsdFromCents(report.revenueCents)}</td>
            </tr>
            <tr>
              <th scope="row">Quote close rate</th>
              <td>
                {formatCloseRate(report.closeRate)} ({report.quotesAccepted} accepted /{' '}
                {report.quotesSent} sent)
              </td>
            </tr>
            <tr>
              <th scope="row">Complaints</th>
              <td>{report.complaints}</td>
            </tr>
            <tr>
              <th scope="row">Re-cleans</th>
              <td>{report.recleans}</td>
            </tr>
            <tr>
              <th scope="row">Refunds</th>
              <td>{formatUsdFromCents(report.refundCents)}</td>
            </tr>
            <tr>
              <th scope="row">Average rating</th>
              <td>
                {formatRatingAverage(report.ratingAverage)}
                {report.ratingCount > 0 ? ` (${report.ratingCount})` : ''}
              </td>
            </tr>
          </tbody>
        </table>
      </section>
      <QualityTable title="By client" rows={report.clients} includeQuotes />
      <QualityTable title="By cleaner" rows={report.cleaners} includeQuotes={false} showRatings />
      <section aria-label="Recent low ratings" className={styles.tablePanel}>
        <h2 className={styles.sectionHeading}>Recent low ratings</h2>
        {report.lowRatings.length === 0 ? (
          <p className={styles.hint}>No low ratings in this range.</p>
        ) : (
          <ul>
            {report.lowRatings.map((row) => (
              <li key={row.visitId}>
                {row.customerLabel}: {row.rating} of 5{row.comment ? `. ${row.comment}` : ''}
              </li>
            ))}
          </ul>
        )}
      </section>
      <p className={styles.hint}>
        Close rate is accepted quotes divided by quotes that were sent, declined, expired, or
        accepted in this range. Drafts are not counted. Quotes are not assigned to a cleaner, so
        cleaner rows show visit revenue, refunds, complaints, and re-cleans. A visit payment is
        split in whole cents across the cleaners on that visit. Refunds that are not tied to a
        payment in this range appear on the Unattributed row.
      </p>
    </>
  );
}

function QualityTable({
  title,
  rows,
  includeQuotes,
  showRatings = false,
}: {
  title: string;
  rows: QualityBreakdownRow[];
  includeQuotes: boolean;
  showRatings?: boolean;
}) {
  return (
    <section aria-label={title} className={styles.tablePanel}>
      <h2 className={styles.sectionHeading}>{title}</h2>
      <div className={styles.tableWrap}>
        <table className={styles.directoryTable}>
          <thead>
            <tr>
              <th scope="col">{includeQuotes ? 'Client' : 'Cleaner'}</th>
              <th scope="col">Revenue</th>
              <th scope="col">Refunds</th>
              {includeQuotes ? <th scope="col">Close rate</th> : null}
              <th scope="col">Complaints</th>
              <th scope="col">Re-cleans</th>
              {showRatings ? <th scope="col">Average rating</th> : null}
              {showRatings ? <th scope="col">Ratings</th> : null}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={includeQuotes ? 6 : showRatings ? 7 : 5}>Nothing in this range.</td>
              </tr>
            ) : (
              rows.map((row) => (
                <tr key={row.id}>
                  <th scope="row">{row.label}</th>
                  <td>{formatUsdFromCents(row.revenueCents)}</td>
                  <td>{formatUsdFromCents(row.refundCents)}</td>
                  {includeQuotes ? <td>{formatCloseRate(row.closeRate)}</td> : null}
                  <td>{row.complaints}</td>
                  <td>{row.recleans}</td>
                  {showRatings ? <td>{formatRatingAverage(row.ratingAverage)}</td> : null}
                  {showRatings ? <td>{row.ratingCount}</td> : null}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
