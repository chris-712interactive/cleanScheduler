import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Calendar, FileText, MessageCircle } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { StatusPill } from '@/components/ui/StatusPill';
import { CustomerCrewChips } from '@/components/customer/CustomerCrewChips';
import { requirePortalAccess } from '@/lib/auth/portalAccess';
import { getCustomerPortalContext } from '@/lib/customer/customerContext';
import { normalizeAssigneeRows } from '@/lib/schedule/mapAssigneeChips';
import { resolveVisitSiteLine } from '@/lib/schedule/resolveVisitSiteLine';
import type { ScheduleAssigneeChip } from '@/lib/schedule/assigneeDisplay';
import { getCustomerPendingRescheduleVisitIds } from '@/lib/customer/pendingRescheduleVisits';
import {
  fetchCustomerQuoteList,
  pendingCustomerQuotes,
  type CustomerQuoteListRow,
} from '@/lib/customer/customerQuoteList';
import { acceptedQuotesWaitingToSchedule } from '@/lib/customer/acceptedQuoteWaiting';
import { loadCustomerCleaningCtas } from '@/lib/customer/customerInstantBookingCta';
import { formatQuoteMoney } from '@/lib/tenant/quoteMoney';
import {
  combinedAmountDueByCurrency,
  openInvoiceBalanceCents,
} from '@/lib/customer/combinedAmountDue';
import { createAdminClient } from '@/lib/supabase/server';
import { requireConnectForOnlinePayments } from '@/lib/billing/requireConnect';
import { headers } from 'next/headers';
import { getPortalContext } from '@/lib/portal';
import {
  captureReferralFromRequest,
  applyStoredReferralAttribution,
} from '@/lib/referrals/referralCookie';
import { loadCustomerWalletSummariesForLinks } from '@/lib/promotions/loadCustomerWalletPortal';
import { CustomerWalletBalanceCard } from './CustomerWalletBalanceCard';
import { loadCustomerPortalConsultationView } from '@/lib/customer/loadCustomerPortalConsultation';
import { customerHasOpenPropertyConsultation } from '@/lib/tenant/propertyConsultationRequest';
import {
  formatNextAppointmentWhen,
  formatUpcomingVisitDate,
  formatUpcomingVisitTimeLine,
  formatVisitDuration,
  formatVisitWhenRange,
} from '@/lib/datetime/formatInTimeZone';
import styles from './dashboard.module.scss';

export const dynamic = 'force-dynamic';

type VisitRow = {
  id: string;
  title: string;
  starts_at: string;
  ends_at: string;
  tenants: { timezone: string } | null;
  tenant_customer_properties: {
    address_line1: string | null;
    address_line2: string | null;
    city: string | null;
    state: string | null;
    postal_code: string | null;
  } | null;
  customers: {
    tenant_customer_properties:
      | {
          is_primary: boolean;
          address_line1: string | null;
          address_line2: string | null;
          city: string | null;
          state: string | null;
          postal_code: string | null;
        }[]
      | null;
  } | null;
  tenant_scheduled_visit_assignees:
    | {
        user_id: string;
        user_profiles: { display_name: string | null; avatar_url: string | null } | null;
      }[]
    | null;
};

type InvoiceRow = {
  id: string;
  tenant_id: string;
  title: string;
  status: string;
  currency: string | null;
  amount_cents: number;
  amount_paid_cents: number;
  due_date: string | null;
  created_at: string;
};

function invoiceBalance(row: InvoiceRow): number {
  return openInvoiceBalanceCents({
    status: row.status,
    currency: row.currency,
    amountCents: row.amount_cents,
    amountPaidCents: row.amount_paid_cents,
  });
}

function visitTimeZone(row: VisitRow): string {
  return row.tenants?.timezone ?? 'America/New_York';
}

function formatInvoiceRef(id: string, title: string): string {
  const t = title.trim();
  if (/^inv[-\s#]/i.test(t)) return t;
  return `INV-${id.replace(/-/g, '').slice(0, 6).toUpperCase()}`;
}

function invoiceStatusLabel(status: string, balanceCents: number): string {
  if (status === 'paid' || balanceCents === 0) return 'Paid';
  if (status === 'void') return 'Void';
  if (status === 'draft') return 'Draft';
  return 'Open';
}

function invoiceStatusTone(
  status: string,
  balanceCents: number,
): 'success' | 'warning' | 'neutral' | 'danger' {
  if (status === 'paid' || balanceCents === 0) return 'success';
  if (status === 'void') return 'neutral';
  if (balanceCents > 0) return 'warning';
  return 'neutral';
}

export default async function CustomerHomePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const auth = await requirePortalAccess('customer', '/');
  const sp = await searchParams;
  const refRaw = typeof sp.ref === 'string' ? sp.ref : sp.ref?.[0];
  if (refRaw) {
    const admin = createAdminClient();
    const h = await headers();
    await captureReferralFromRequest(admin, {
      rawCode: refRaw,
      landingPath: '/',
      clientIp: h.get('x-forwarded-for')?.split(',')[0]?.trim() ?? h.get('x-real-ip'),
      userAgent: h.get('user-agent'),
    });
  }

  const ctx = await getCustomerPortalContext(auth.user.id);

  if (!ctx) {
    redirect('/access-denied?reason=no_customer_profile');
  }

  const admin = createAdminClient();
  const portal = await getPortalContext();
  const scopedSlug = portal.tenantSlug?.toLowerCase();
  const referralLink =
    (scopedSlug ? ctx.links.find((l) => l.tenantSlug === scopedSlug) : null) ??
    ctx.links.find((l) => l.isPrimary) ??
    ctx.links[0];

  if (referralLink) {
    try {
      await applyStoredReferralAttribution(admin, {
        tenantId: referralLink.tenantId,
        refereeCustomerId: referralLink.customerId,
      });
    } catch (error) {
      console.error('[customer-home] referral attribution failed:', error);
    }
  }

  const consultationView = referralLink
    ? await loadCustomerPortalConsultationView(
        admin,
        referralLink.tenantId,
        referralLink.customerId,
      )
    : null;

  const nowIso = new Date().toISOString();

  const { data: identity } = await admin
    .from('customer_identities')
    .select('first_name, full_name, email')
    .eq('auth_user_id', auth.user.id)
    .maybeSingle();

  const welcomeName =
    identity?.first_name?.trim() ||
    identity?.full_name?.trim()?.split(/\s+/)[0] ||
    identity?.email?.trim()?.split('@')[0] ||
    'there';

  let nextVisit: VisitRow | null = null;
  let upcomingVisits: VisitRow[] = [];
  let nextVisitCrew: ScheduleAssigneeChip[] = [];

  if (ctx.customerIds.length > 0) {
    const { data: visits } = await admin
      .from('tenant_scheduled_visits')
      .select(
        `
        id,
        title,
        starts_at,
        ends_at,
        tenants:tenants!inner ( timezone ),
        tenant_customer_properties (
          address_line1,
          address_line2,
          city,
          state,
          postal_code
        ),
        customers (
          tenant_customer_properties (
            is_primary,
            address_line1,
            address_line2,
            city,
            state,
            postal_code
          )
        ),
        tenant_scheduled_visit_assignees (
          user_id,
          user_profiles ( display_name, avatar_url )
        )
      `,
      )
      .in('customer_id', ctx.customerIds)
      .eq('status', 'scheduled')
      .gte('starts_at', nowIso)
      .order('starts_at', { ascending: true })
      .limit(5);

    const rows = (visits ?? []) as VisitRow[];
    nextVisit = rows[0] ?? null;
    upcomingVisits = rows.slice(0, 4);

    if (nextVisit) {
      nextVisitCrew = normalizeAssigneeRows(
        nextVisit.tenant_scheduled_visit_assignees as Parameters<typeof normalizeAssigneeRows>[0],
      );
    }
  }

  let openInvoice: InvoiceRow | null = null;
  let recentInvoices: InvoiceRow[] = [];
  let amountDueByCurrency: { currency: string; amountCents: number }[] = [];
  let dueInvoiceCount = 0;
  let dueCompanyCount = 0;

  if (ctx.customerIds.length > 0) {
    const { data: invoices } = await admin
      .from('tenant_invoices')
      .select(
        'id, tenant_id, title, status, currency, amount_cents, amount_paid_cents, due_date, created_at',
      )
      .in('customer_id', ctx.customerIds)
      .order('created_at', { ascending: false });

    const list = (invoices ?? []) as InvoiceRow[];
    recentInvoices = list.slice(0, 4);
    amountDueByCurrency = combinedAmountDueByCurrency(
      list.map((row) => ({
        status: row.status,
        currency: row.currency,
        amountCents: row.amount_cents,
        amountPaidCents: row.amount_paid_cents,
      })),
    );
    const dueInvoices = list.filter((row) => invoiceBalance(row) > 0);
    dueInvoiceCount = dueInvoices.length;
    dueCompanyCount = new Set(dueInvoices.map((row) => row.tenant_id)).size;

    openInvoice =
      [...dueInvoices].sort((a, b) => {
        const ad = a.due_date ? new Date(a.due_date).getTime() : Infinity;
        const bd = b.due_date ? new Date(b.due_date).getTime() : Infinity;
        return ad - bd;
      })[0] ?? null;
  }

  const openInvoicePayGate = openInvoice
    ? await requireConnectForOnlinePayments(admin, openInvoice.tenant_id)
    : null;
  const openInvoicePayOnline = Boolean(openInvoicePayGate?.ok);

  let pendingQuote: CustomerQuoteListRow | null = null;
  let acceptedWaitingQuote: CustomerQuoteListRow | null = null;
  if (ctx.customerIds.length > 0) {
    const { rows: quoteRows } = await fetchCustomerQuoteList(admin, ctx.customerIds);
    pendingQuote = pendingCustomerQuotes(quoteRows)[0] ?? null;
    const acceptedIds = quoteRows.filter((row) => row.status === 'accepted').map((row) => row.id);
    const { data: quoteVisits } =
      acceptedIds.length > 0
        ? await admin
            .from('tenant_scheduled_visits')
            .select('quote_id, status')
            .in('customer_id', ctx.customerIds)
            .in('quote_id', acceptedIds)
        : { data: [] as { quote_id: string | null; status: string }[] };
    acceptedWaitingQuote = acceptedQuotesWaitingToSchedule(quoteRows, quoteVisits ?? [])[0] ?? null;
  }

  const cleaningCtas = await loadCustomerCleaningCtas(admin, ctx.links, auth.user.id);

  const nextSite = nextVisit
    ? resolveVisitSiteLine(
        nextVisit.tenant_customer_properties,
        nextVisit.customers?.tenant_customer_properties,
      )
    : '';
  const nextDuration = nextVisit ? formatVisitDuration(nextVisit.starts_at, nextVisit.ends_at) : '';
  const nextServiceLine = nextVisit
    ? [nextVisit.title || 'Cleaning visit', nextDuration].filter(Boolean).join(' · ')
    : '';

  const pendingRescheduleVisitIds = await getCustomerPendingRescheduleVisitIds(ctx.customerIds);
  const openPropertyRequest = await customerHasOpenPropertyConsultation(admin, ctx.customerIds);
  const walletSummaries = await loadCustomerWalletSummariesForLinks(admin, ctx.links);

  return (
    <div className={styles.dashboardPage}>
      <header className={styles.dashboardHeader}>
        <h1 className={styles.dashboardTitle}>Welcome back, {welcomeName}</h1>
        <p className={styles.dashboardSubtitle}>
          Here&apos;s what&apos;s happening with your cleaning service
        </p>
      </header>

      <div className={styles.dashboardGrid}>
        <div className={styles.mainColumn}>
          {openPropertyRequest ? (
            <section className={styles.card}>
              <div className={styles.cardBody}>
                <p className={styles.eyebrow}>Properties</p>
                <h2 className={styles.cardTitle}>A new location is in progress</h2>
                <p className={styles.emptyText}>
                  Your cleaner will schedule a consultation before quoting that address.
                </p>
                <Button as={Link} href="/properties" variant="secondary">
                  View properties
                </Button>
              </div>
            </section>
          ) : null}

          {consultationView ? (
            <section className={styles.card}>
              <div className={styles.cardBody}>
                <p className={styles.eyebrow}>Consultation</p>
                {consultationView.status === 'needs_scheduling' ? (
                  <>
                    <h2 className={styles.cardTitle}>Consultation coming up</h2>
                    <p className={styles.emptyText}>
                      Your provider will schedule a consultation walkthrough before quoting your
                      service. We will notify you when it is booked.
                    </p>
                  </>
                ) : consultationView.nextConsultation ? (
                  <>
                    <h2 className={styles.cardTitle}>Consultation scheduled</h2>
                    <p className={styles.nextWhen}>
                      {formatVisitWhenRange(
                        consultationView.nextConsultation.startsAt,
                        consultationView.nextConsultation.endsAt,
                        consultationView.tenantTimezone,
                      )}
                    </p>
                    {consultationView.nextConsultation.siteLine ? (
                      <p className={styles.nextMeta}>
                        {consultationView.nextConsultation.siteLine}
                      </p>
                    ) : null}
                  </>
                ) : null}
              </div>
            </section>
          ) : null}

          <section className={`${styles.card} ${styles.nextCard}`}>
            <div className={styles.cardBody}>
              <p className={styles.eyebrow}>Next appointment</p>
              {nextVisit ? (
                <div className={styles.nextCardInner}>
                  {pendingRescheduleVisitIds.has(nextVisit.id) ? (
                    <StatusPill tone="warning" className={styles.reschedulePendingPill}>
                      Reschedule requested — your provider is reviewing
                    </StatusPill>
                  ) : null}
                  <div className={styles.nextCardDetailsRow}>
                    <div className={styles.nextCardCopy}>
                      <p className={styles.nextWhen}>
                        {formatNextAppointmentWhen(nextVisit.starts_at, visitTimeZone(nextVisit))}
                      </p>
                      {nextServiceLine ? (
                        <p className={styles.nextMeta}>{nextServiceLine}</p>
                      ) : null}
                      {nextSite ? <p className={styles.nextMeta}>{nextSite}</p> : null}
                    </div>
                    {nextVisitCrew.length > 0 ? (
                      <CustomerCrewChips assignees={nextVisitCrew} />
                    ) : null}
                  </div>
                  <div className={styles.nextActions}>
                    {pendingRescheduleVisitIds.has(nextVisit.id) ? (
                      <span className={styles.reschedulePendingNote}>
                        Waiting for your provider to confirm a new time
                      </span>
                    ) : (
                      <Link
                        href={`/visits/reschedule?visit=${nextVisit.id}`}
                        className={styles.outlineBtn}
                      >
                        <Calendar size={16} aria-hidden />
                        Reschedule
                      </Link>
                    )}
                    <Link href="/messages" className={styles.outlineBtn}>
                      <FileText size={16} aria-hidden />
                      Add note
                    </Link>
                  </div>
                </div>
              ) : (
                <p className={styles.emptyText}>
                  {ctx.customerIds.length === 0
                    ? 'Link your account to a provider to see upcoming cleanings here.'
                    : 'No upcoming appointments scheduled yet.'}
                </p>
              )}
            </div>
          </section>

          {amountDueByCurrency.length > 0 ? (
            <section className={`${styles.card} ${styles.amountDueCard}`}>
              <div className={styles.cardBody}>
                <p className={`${styles.eyebrow} ${styles.amountDueEyebrow}`}>Amount due</p>
                <div className={styles.amountDueInner}>
                  <div>
                    {amountDueByCurrency.length === 1 ? (
                      <p className={styles.amountDueAmount}>
                        {formatQuoteMoney(
                          amountDueByCurrency[0]?.amountCents ?? 0,
                          amountDueByCurrency[0]?.currency ?? 'usd',
                        )}
                      </p>
                    ) : (
                      <ul className={styles.amountDueList}>
                        {amountDueByCurrency.map((row) => (
                          <li key={row.currency} className={styles.amountDueListItem}>
                            <span className={styles.amountDueCurrency}>
                              {row.currency.toUpperCase()}
                            </span>
                            <span className={styles.amountDueSplit}>
                              {formatQuoteMoney(row.amountCents, row.currency)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                    <p className={styles.nextMeta}>
                      {dueCompanyCount > 1
                        ? `Combined across ${dueCompanyCount} cleaning companies`
                        : dueInvoiceCount > 1
                          ? `Combined across ${dueInvoiceCount} open invoices`
                          : openInvoice
                            ? `Invoice ${formatInvoiceRef(openInvoice.id, openInvoice.title)}${
                                openInvoice.due_date
                                  ? ` · Due ${new Date(
                                      String(openInvoice.due_date),
                                    ).toLocaleDateString(undefined, {
                                      month: 'short',
                                      day: 'numeric',
                                    })}`
                                  : ''
                              }`
                            : 'Open balance'}
                    </p>
                  </div>
                  {openInvoice ? (
                    <Button variant="primary" as="a" href={`/invoices/${openInvoice.id}`}>
                      {openInvoicePayOnline ? 'Pay now' : 'View invoice'}
                    </Button>
                  ) : null}
                </div>
              </div>
            </section>
          ) : null}

          <CustomerWalletBalanceCard wallets={walletSummaries} />

          {acceptedWaitingQuote ? (
            <section className={`${styles.card} ${styles.quoteAwaitingCard}`}>
              <div className={styles.cardBody}>
                <p className={`${styles.eyebrow} ${styles.quoteAwaitingEyebrow}`}>
                  Accepted, waiting to be scheduled
                </p>
                <div className={styles.quoteAwaitingInner}>
                  <div>
                    <p className={styles.quoteAwaitingAmount}>{acceptedWaitingQuote.title}</p>
                    <p className={styles.nextMeta}>
                      From {acceptedWaitingQuote.tenants?.name ?? 'your provider'}
                    </p>
                    <p className={styles.nextMeta}>
                      Your provider has the accepted quote and has not scheduled the visit yet.
                    </p>
                  </div>
                  <Button variant="primary" as="a" href={`/quotes/${acceptedWaitingQuote.id}`}>
                    View quote
                  </Button>
                </div>
              </div>
            </section>
          ) : null}

          {cleaningCtas.length > 0 ? (
            <section className={styles.card}>
              <div className={styles.cardBody}>
                <p className={styles.eyebrow}>Need a cleaning?</p>
                <div className={styles.nextActions}>
                  {cleaningCtas.map((cta) => (
                    <Button key={cta.customerId} variant="secondary" as="a" href={cta.href}>
                      {ctx.links.length > 1 ? `${cta.label} · ${cta.tenantName}` : cta.label}
                    </Button>
                  ))}
                </div>
              </div>
            </section>
          ) : null}

          {pendingQuote ? (
            <section className={`${styles.card} ${styles.quoteAwaitingCard}`}>
              <div className={styles.cardBody}>
                <p className={`${styles.eyebrow} ${styles.quoteAwaitingEyebrow}`}>
                  Quote awaiting review
                </p>
                <div className={styles.quoteAwaitingInner}>
                  <div>
                    <p className={styles.quoteAwaitingAmount}>
                      {formatQuoteMoney(pendingQuote.amount_cents, pendingQuote.currency)}
                    </p>
                    <p className={styles.nextMeta}>{pendingQuote.title}</p>
                    <p className={styles.nextMeta}>
                      From {pendingQuote.tenants?.name ?? 'your provider'}
                      {pendingQuote.valid_until
                        ? ` · Valid through ${new Date(
                            String(pendingQuote.valid_until),
                          ).toLocaleDateString(undefined, {
                            month: 'short',
                            day: 'numeric',
                          })}`
                        : ''}
                    </p>
                  </div>
                  <Button variant="primary" as="a" href={`/quotes/${pendingQuote.id}`}>
                    Review quote
                  </Button>
                </div>
              </div>
            </section>
          ) : null}

          <section className={styles.card}>
            <div className={styles.cardBody}>
              <h2 className={styles.cardTitle}>Recent invoices</h2>
              {recentInvoices.length > 0 ? (
                <table className={styles.invoiceTable}>
                  <thead>
                    <tr>
                      <th scope="col">Date</th>
                      <th scope="col">Invoice</th>
                      <th scope="col">Amount</th>
                      <th scope="col">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recentInvoices.map((row) => {
                      const balance = Math.max(0, row.amount_cents - row.amount_paid_cents);
                      const statusLabel = invoiceStatusLabel(row.status, balance);
                      return (
                        <tr key={row.id}>
                          <td>
                            {new Date(row.created_at).toLocaleDateString(undefined, {
                              month: 'short',
                              day: 'numeric',
                              year: 'numeric',
                            })}
                          </td>
                          <td>
                            <Link href={`/invoices/${row.id}`} className={styles.invoiceLink}>
                              {formatInvoiceRef(row.id, row.title)}
                            </Link>
                          </td>
                          <td className={styles.invoiceAmount}>
                            {formatQuoteMoney(row.amount_cents, row.currency ?? 'usd')}
                          </td>
                          <td>
                            <StatusPill tone={invoiceStatusTone(row.status, balance)}>
                              {statusLabel}
                            </StatusPill>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              ) : (
                <p className={styles.emptyText}>
                  Invoices from your providers will appear here once they are issued.
                </p>
              )}
            </div>
          </section>
        </div>

        <aside className={styles.sideColumn}>
          <section className={styles.card}>
            <div className={styles.cardBody}>
              <h2 className={styles.cardTitle}>Upcoming appointments</h2>
              {upcomingVisits.length > 0 ? (
                <ul className={styles.upcomingList}>
                  {upcomingVisits.map((visit) => (
                    <li key={visit.id} className={styles.upcomingRow}>
                      <div>
                        <p className={styles.upcomingDate}>
                          {formatUpcomingVisitDate(visit.starts_at, visitTimeZone(visit))}
                        </p>
                        <p className={styles.upcomingTime}>
                          {formatUpcomingVisitTimeLine(
                            visit.starts_at,
                            visit.ends_at,
                            visitTimeZone(visit),
                          )}
                        </p>
                        {pendingRescheduleVisitIds.has(visit.id) ? (
                          <StatusPill
                            tone="warning"
                            className={styles.reschedulePendingPillCompact}
                          >
                            Reschedule pending
                          </StatusPill>
                        ) : null}
                      </div>
                      <Link
                        href="/visits"
                        className={styles.calendarBtn}
                        aria-label={`View visit on ${formatUpcomingVisitDate(visit.starts_at, visitTimeZone(visit))}`}
                      >
                        <Calendar size={18} aria-hidden />
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          </section>

          <section className={styles.card}>
            <div className={`${styles.cardBody} ${styles.supportCard}`}>
              <div className={styles.supportIcon} aria-hidden>
                <MessageCircle size={28} />
              </div>
              <h2 className={styles.supportTitle}>Have a question?</h2>
              <p className={styles.supportText}>
                We&apos;re here to help! Send us a message and we&apos;ll get back to you soon.
              </p>
              <Button variant="primary" fullWidth as="a" href="/messages">
                Send a message
              </Button>
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}
