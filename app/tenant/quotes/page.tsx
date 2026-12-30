import Link from 'next/link';
import { FileText, Plus } from 'lucide-react';
import { PageHeader } from '@/components/portal/PageHeader';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { Stack } from '@/components/layout/Stack';
import { Button } from '@/components/ui/Button';
import { Alert } from '@/components/ui/Alert';
import { createTenantPortalDbClient, createAdminClient } from '@/lib/supabase/server';
import { getPortalContext } from '@/lib/portal';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { loadTenantOperationalSettings } from '@/lib/tenant/loadTenantOperationalSettings';
import { loadTenantQuotePipelineStages } from '@/lib/tenant/quotePipelineStages';
import { quoteSaveNotice } from '@/lib/tenant/quoteStructuredFields';
import {
  hasPermission,
  resolveMembershipPermissions,
} from '@/lib/tenant/resolveMembershipPermissions';
import type { QuoteListEmbedRow } from '@/lib/tenant/quoteEmbedTypes';
import nextDynamic from 'next/dynamic';
import { PortalRouteLoading } from '@/components/portal/PortalRouteLoading';
import { QuotePipelineLiveSync } from './QuotePipelineLiveSync';
import { collidingImportedRefs } from '@/lib/billing/importedQuoteFields';
import { quoteDisplayLabel } from '@/lib/billing/importedQuoteFields';
import styles from './quotes.module.scss';

const QuotesBoard = nextDynamic(
  () => import('./QuotesBoard').then((m) => ({ default: m.QuotesBoard })),
  {
    loading: () => <PortalRouteLoading variant="board" />,
  },
);

export const dynamic = 'force-dynamic';

type QuotesView = 'active' | 'archived';

function firstParam(value: string | string[] | undefined): string | undefined {
  if (!value) return undefined;
  return Array.isArray(value) ? value[0] : value;
}

function parseView(raw: string | undefined): QuotesView {
  return raw === 'archived' ? 'archived' : 'active';
}

function quoteStatusLabel(status: QuoteListEmbedRow['status']): string {
  return status.replace('_', ' ');
}

export default async function TenantQuotesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const view = parseView(firstParam(sp.view));
  const notice = quoteSaveNotice(firstParam(sp.notice));
  const quoteQuery = (firstParam(sp.q) ?? '').trim().slice(0, 120);
  const { tenantSlug } = await getPortalContext();
  const membership = await requireTenantPortalAccess(tenantSlug ?? '', '/quotes');

  const supabase = createTenantPortalDbClient();

  const quotesRes = await supabase
    .from('tenant_quotes')
    .select(
      `
        id,
        title,
        status,
        amount_cents,
        currency,
        created_at,
        customer_id,
        property_id,
        quote_group_id,
        version_number,
        is_locked,
        superseded_by_quote_id,
        pipeline_stage_id,
        valid_until,
        imported_quote_id,
        imported_source,
        customers (
          customer_identities (
            first_name,
            last_name,
            full_name
          )
        ),
        tenant_customer_properties (
          label,
          address_line1,
          address_line2,
          city,
          state,
          postal_code
        )
      `,
    )
    .eq('tenant_id', membership.tenantId)
    .is('superseded_by_quote_id', null)
    .overrideTypes<QuoteListEmbedRow[], { merge: false }>();

  let quotes = quotesRes.data ?? [];
  let quotesError = quotesRes.error;
  if (quotesRes.error && quotesRes.error.message.toLowerCase().includes('imported_quote_id')) {
    const fallback = await supabase
      .from('tenant_quotes')
      .select(
        `
        id,
        title,
        status,
        amount_cents,
        currency,
        created_at,
        customer_id,
        property_id,
        quote_group_id,
        version_number,
        is_locked,
        superseded_by_quote_id,
        pipeline_stage_id,
        valid_until,
        customers (
          customer_identities (
            first_name,
            last_name,
            full_name
          )
        ),
        tenant_customer_properties (
          label,
          address_line1,
          address_line2,
          city,
          state,
          postal_code
        )
      `,
      )
      .eq('tenant_id', membership.tenantId)
      .is('superseded_by_quote_id', null)
      .overrideTypes<QuoteListEmbedRow[], { merge: false }>();
    quotes = fallback.data ?? [];
    quotesError = fallback.error;
  }
  const collidingQuoteIds = collidingImportedRefs(
    quotes.map((quote) => ({
      importedId: quote.imported_quote_id,
      source: quote.imported_source,
    })),
  );
  quotes = quotes.map((quote) => ({
    ...quote,
    importedSourceCollision: Boolean(
      quote.imported_quote_id && collidingQuoteIds.has(quote.imported_quote_id),
    ),
  }));
  if (quoteQuery) {
    const needle = quoteQuery.toLowerCase();
    quotes = quotes.filter((quote) => {
      const ident = quote.customers?.customer_identities;
      const name = ident
        ? `${ident.full_name ?? ''} ${ident.first_name ?? ''} ${ident.last_name ?? ''}`
        : '';
      return [quote.title, quote.imported_quote_id ?? '', name]
        .join(' ')
        .toLowerCase()
        .includes(needle);
    });
  }
  const quoteIds = quotes.map((q) => q.id);
  const { data: visitsWithQuote } =
    quoteIds.length === 0
      ? { data: [] as { quote_id: string | null }[] }
      : await supabase
          .from('tenant_scheduled_visits')
          .select('quote_id')
          .eq('tenant_id', membership.tenantId)
          .in('quote_id', quoteIds);
  const scheduledQuoteIds = new Set(
    (visitsWithQuote ?? []).map((row) => row.quote_id).filter((id): id is string => Boolean(id)),
  );

  const archivedQuotes = quotes.filter(
    (q) => q.status === 'accepted' && scheduledQuoteIds.has(q.id),
  );
  const archivedQuoteIdSet = new Set(archivedQuotes.map((q) => q.id));
  const activeQuotes = quotes.filter((q) => !archivedQuoteIdSet.has(q.id));

  const admin = createAdminClient();
  const permissions = await resolveMembershipPermissions(admin, membership);
  const canManageQuotes = hasPermission(permissions, 'quotes.manage');
  const canManageSchedule = hasPermission(permissions, 'schedule.manage');
  const ops = await loadTenantOperationalSettings(admin, membership.tenantId);
  const pipelineStages = await loadTenantQuotePipelineStages(admin, membership.tenantId);
  const needsSchedulingQuoteIds =
    ops.acceptedQuoteScheduleMode === 'prompt_staff'
      ? new Set(
          activeQuotes
            .filter((q) => q.status === 'accepted' && !scheduledQuoteIds.has(q.id))
            .map((q) => q.id),
        )
      : new Set<string>();

  const activeTabHref = '/quotes';
  const archivedTabHref = '/quotes?view=archived';

  return (
    <>
      <PageHeader
        title="Quotes"
        titleHint={
          view === 'archived'
            ? 'Accepted quotes move here after they are attached to scheduled work.'
            : 'Drag cards between columns on desktop, or pick a stage and use Move to on smaller screens. When a customer accepts or declines, the card moves on its own.'
        }
        actions={
          <div className={styles.quoteHeaderActions}>
            {canManageSchedule ? (
              <Button as="a" href="/schedule/new?purpose=consultation" variant="secondary">
                Schedule consultation
              </Button>
            ) : null}
            {canManageQuotes ? (
              <>
                <Button variant="secondary" as="a" href="/quotes/import">
                  Import quotes
                </Button>
                <Button variant="primary" as="a" href="/quotes/new" iconLeft={<Plus size={16} />}>
                  Add quote
                </Button>
              </>
            ) : null}
          </div>
        }
      />

      <Stack gap={6}>
        {notice ? (
          <p className={styles.error} role="status">
            {notice}
          </p>
        ) : null}
        <QuotePipelineLiveSync tenantId={membership.tenantId} />
        <nav className={styles.viewTabs} aria-label="Quote views">
          <Link
            href={activeTabHref}
            className={styles.viewTab}
            data-active={view === 'active' || undefined}
          >
            Active pipeline ({activeQuotes.length})
          </Link>
          <Link
            href={archivedTabHref}
            className={styles.viewTab}
            data-active={view === 'archived' || undefined}
          >
            Archived history ({archivedQuotes.length})
          </Link>
        </nav>

        <form className={styles.quoteSearch} method="get" action="/quotes">
          {view === 'archived' ? <input type="hidden" name="view" value="archived" /> : null}
          <label className={styles.quoteSearchLabel} htmlFor="quote-search">
            Search quotes
          </label>
          <input
            id="quote-search"
            name="q"
            type="search"
            defaultValue={quoteQuery}
            placeholder="Title, customer, or previous quote number"
          />
          <Button type="submit" variant="secondary">
            Search
          </Button>
        </form>

        {quotesError ? (
          <Card>
            <Alert>Could not load quotes ({quotesError.message}).</Alert>
          </Card>
        ) : view === 'active' && activeQuotes.length === 0 ? (
          <Card>
            <EmptyState
              icon={<FileText size={28} strokeWidth={1.75} />}
              title="No quotes yet"
              description="Create a quote to start the scheduling and invoicing workflow."
              action={
                canManageQuotes ? (
                  <Button as={Link} href="/quotes/new" iconLeft={<Plus size={16} />}>
                    Add your first quote
                  </Button>
                ) : undefined
              }
            />
          </Card>
        ) : view === 'archived' && archivedQuotes.length === 0 ? (
          <Card>
            <EmptyState
              icon={<FileText size={28} strokeWidth={1.75} />}
              title="No archived quotes"
              description="Accepted quotes appear here after they are tied to a scheduled visit."
            />
          </Card>
        ) : view === 'archived' ? (
          <Card
            title="Archived quote history"
            description="Accepted quotes retained for records and customer history."
          >
            <ul className={styles.list}>
              {archivedQuotes.map((quote) => (
                <li key={quote.id} className={styles.row}>
                  <div>
                    <Link href={`/quotes/${quote.id}`} className={styles.titleLink}>
                      {quoteDisplayLabel({
                        title: quote.title,
                        importedQuoteId: quote.imported_quote_id,
                        importedSource: quote.imported_source,
                        showSource: Boolean(quote.importedSourceCollision),
                      })}
                    </Link>
                    <p className={styles.sub}>
                      Created {new Date(quote.created_at).toLocaleDateString()} · v
                      {quote.version_number}
                    </p>
                  </div>
                  <span className={styles.status}>{quoteStatusLabel(quote.status)}</span>
                </li>
              ))}
            </ul>
          </Card>
        ) : (
          <>
            {needsSchedulingQuoteIds.size > 0 ? (
              <p className={styles.schedulingQueueBanner} role="status">
                {needsSchedulingQuoteIds.size}{' '}
                {needsSchedulingQuoteIds.size === 1
                  ? 'accepted quote needs'
                  : 'accepted quotes need'}{' '}
                a first visit scheduled. Open the quote and use Schedule to book work.
              </p>
            ) : null}
            <QuotesBoard
              tenantId={membership.tenantId}
              tenantSlug={membership.tenantSlug}
              quotes={activeQuotes}
              stages={pipelineStages}
              needsSchedulingQuoteIds={needsSchedulingQuoteIds}
              canManageQuotes={canManageQuotes}
            />
          </>
        )}
      </Stack>
    </>
  );
}
