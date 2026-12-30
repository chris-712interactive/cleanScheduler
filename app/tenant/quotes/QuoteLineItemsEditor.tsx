'use client';

import { useCallback, useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { Tables } from '@/lib/supabase/database.types';
import type { QuoteLineFrequency } from '@/lib/tenant/quoteLineFrequency';
import {
  QUOTE_LINE_FREQUENCY_OPTIONS,
  parseQuoteLineFrequency,
} from '@/lib/tenant/quoteLineFrequency';
import type { QuoteLineDiscountKind } from '@/lib/tenant/quoteHeaderPricingForm';
import { QUOTE_LINE_DISCOUNT_OPTIONS } from '@/lib/tenant/quoteHeaderPricingForm';
import type { QuoteLinePricingMethod } from '@/lib/tenant/quoteLinePricingMethod';
import { QUOTE_LINE_PRICING_METHOD_OPTIONS } from '@/lib/tenant/quoteLinePricingMethod';
import {
  computeSqftBid,
  resolveBillableSqft,
  sqftBidSummaryLines,
  type SqftBidBreakdown,
} from '@/lib/tenant/sqftBid';
import {
  defaultAutoScheduleVisitCount,
  isRecurringQuoteLineFrequency,
} from '@/lib/tenant/quoteLineAutoSchedule';
import {
  findCatalogEntry,
  jobTypeTemplateForKind,
  type JobTypeCatalogEntry,
} from '@/lib/tenant/jobTypeCatalog';
import type { CustomerPropertyKind } from '@/lib/tenant/propertyKindLabels';
import {
  quotePrefillFromJobType,
  type JobTypeQuotePrice,
} from '@/lib/tenant/serviceImport/quotePrefill';
import styles from './quotes.module.scss';

export type QuoteLineItemDraft = {
  key: string;
  service_label: string;
  display_title: string;
  service_template_id: string;
  frequency: QuoteLineFrequency;
  frequency_detail: string;
  amount_dollars: string;
  line_discount_kind: QuoteLineDiscountKind;
  line_discount_input: string;
  pricing_method: QuoteLinePricingMethod;
  estimated_hours: string;
  sqft_rate_dollars: string;
  billable_sqft: string;
  times_per_week: string;
  times_per_month: string;
  production_sqft_per_hour: string;
  auto_schedule_on_accept: boolean;
  auto_schedule_visit_count: string;
};

type QuoteLineItemRow = Pick<
  Tables<'tenant_quote_line_items'>,
  | 'id'
  | 'sort_order'
  | 'service_label'
  | 'display_title'
  | 'frequency'
  | 'frequency_detail'
  | 'amount_cents'
  | 'line_discount_kind'
  | 'line_discount_value'
  | 'pricing_method'
  | 'estimated_hours'
  | 'sqft_rate_cents'
  | 'billable_sqft'
  | 'bid_visits'
  | 'bid_period'
  | 'production_sqft_per_hour'
  | 'auto_schedule_on_accept'
  | 'auto_schedule_visit_count'
  | 'service_template_id'
>;

function discountInputFromRow(kind: QuoteLineDiscountKind, value: number): string {
  if (kind === 'none' || value <= 0) return '';
  if (kind === 'percent') return String(value / 100);
  return (value / 100).toFixed(2);
}

export function createEmptyQuoteLineDraft(): QuoteLineItemDraft {
  return {
    key:
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `row_${Math.random()}`,
    service_label: '',
    display_title: '',
    service_template_id: '',
    frequency: 'one_time',
    frequency_detail: '',
    amount_dollars: '',
    line_discount_kind: 'none',
    line_discount_input: '',
    pricing_method: 'flat',
    estimated_hours: '',
    sqft_rate_dollars: '',
    billable_sqft: '',
    times_per_week: '',
    times_per_month: '',
    production_sqft_per_hour: '',
    auto_schedule_on_accept: false,
    auto_schedule_visit_count: '',
  };
}

/** Maps persisted rows to editor state; preserves `sort_order`. */
export function draftsFromQuoteLineRows(
  rows: QuoteLineItemRow[] | null | undefined,
): QuoteLineItemDraft[] {
  if (!rows?.length) return [];
  return [...rows]
    .sort((a, b) => a.sort_order - b.sort_order)
    .map((l) => ({
      key: l.id,
      service_label: l.service_label,
      display_title: l.display_title ?? '',
      service_template_id: l.service_template_id ?? '',
      frequency: l.frequency,
      frequency_detail: l.frequency_detail ?? '',
      amount_dollars: (l.amount_cents / 100).toFixed(2),
      line_discount_kind: l.line_discount_kind,
      line_discount_input: discountInputFromRow(l.line_discount_kind, l.line_discount_value),
      pricing_method: l.pricing_method ?? 'flat',
      estimated_hours:
        l.estimated_hours != null && Number(l.estimated_hours) > 0 ? String(l.estimated_hours) : '',
      sqft_rate_dollars:
        l.sqft_rate_cents != null && l.sqft_rate_cents >= 0
          ? (l.sqft_rate_cents / 100).toFixed(2)
          : '',
      billable_sqft: l.billable_sqft != null && l.billable_sqft > 0 ? String(l.billable_sqft) : '',
      times_per_week: '',
      times_per_month:
        l.pricing_method === 'per_sqft' && l.bid_period === 'month' && l.bid_visits != null
          ? String(l.bid_visits)
          : '',
      production_sqft_per_hour:
        l.production_sqft_per_hour != null && Number(l.production_sqft_per_hour) > 0
          ? String(l.production_sqft_per_hour)
          : '',
      auto_schedule_on_accept: l.auto_schedule_on_accept ?? false,
      auto_schedule_visit_count:
        l.auto_schedule_visit_count != null && l.auto_schedule_visit_count > 0
          ? String(l.auto_schedule_visit_count)
          : l.auto_schedule_on_accept && isRecurringQuoteLineFrequency(l.frequency)
            ? String(defaultAutoScheduleVisitCount(l.frequency))
            : '',
    }));
}

function catalogDefaultHoursForRow(
  row: QuoteLineItemDraft,
  catalog: JobTypeCatalogEntry[],
  propertyKind?: CustomerPropertyKind | null,
): number | null {
  const entry = findCatalogEntry(catalog, {
    serviceTemplateId: row.service_template_id || null,
    serviceLabel: row.service_label,
    propertyKind,
  });
  return entry?.estimated_hours ?? null;
}

function AutoScheduleFields({
  row,
  updateRow,
  catalogDefaultHours,
  autoScheduleEnabled,
}: {
  row: QuoteLineItemDraft;
  updateRow: (key: string, patch: Partial<QuoteLineItemDraft>) => void;
  catalogDefaultHours: number | null;
  autoScheduleEnabled: boolean;
}) {
  if (!autoScheduleEnabled) {
    return (
      <div className={styles.lineItemAutoSchedule}>
        <p className={styles.lineItemAutoScheduleHint}>
          Automatic scheduling is off for this workspace. Turn it on under{' '}
          <a href="/settings/operations" className={styles.inlineLink}>
            Settings → Operations
          </a>{' '}
          to flag lines for visits when a customer accepts.
        </p>
        <input type="hidden" name="line_auto_schedule" value="false" readOnly />
        <input
          name="line_estimated_hours"
          className={styles.visuallyHidden}
          value=""
          readOnly
          tabIndex={-1}
          aria-hidden
        />
        <input
          name="line_auto_schedule_visit_count"
          className={styles.visuallyHidden}
          value=""
          readOnly
          tabIndex={-1}
          aria-hidden
        />
      </div>
    );
  }

  const showVisitCount =
    row.auto_schedule_on_accept && isRecurringQuoteLineFrequency(row.frequency);

  return (
    <div className={styles.lineItemAutoSchedule}>
      <label className={styles.lineItemAutoScheduleLabel} htmlFor={`line_auto_schedule_${row.key}`}>
        <input
          id={`line_auto_schedule_${row.key}`}
          type="checkbox"
          checked={row.auto_schedule_on_accept}
          onChange={(e) => {
            const auto_schedule_on_accept = e.target.checked;
            updateRow(row.key, {
              auto_schedule_on_accept,
              auto_schedule_visit_count:
                auto_schedule_on_accept && isRecurringQuoteLineFrequency(row.frequency)
                  ? row.auto_schedule_visit_count ||
                    String(defaultAutoScheduleVisitCount(row.frequency))
                  : '',
              estimated_hours: auto_schedule_on_accept ? row.estimated_hours : '',
            });
          }}
        />
        <span>
          Auto-schedule on accept
          <span className={styles.lineItemAutoScheduleHint}>
            {' '}
            — create visits for this line when the customer accepts.
          </span>
        </span>
      </label>
      <input
        type="hidden"
        name="line_auto_schedule"
        value={row.auto_schedule_on_accept ? 'true' : 'false'}
        readOnly
      />
      {row.auto_schedule_on_accept ? (
        <>
          <label className={styles.label} htmlFor={`line_visit_duration_${row.key}`}>
            Visit duration (hours)
          </label>
          <input
            id={`line_visit_duration_${row.key}`}
            name="line_estimated_hours"
            className={`${styles.input} ${styles.lineItemAutoScheduleCount}`}
            inputMode="decimal"
            placeholder={
              catalogDefaultHours != null ? `Default: ${catalogDefaultHours}` : 'Default: 2'
            }
            value={row.estimated_hours}
            onChange={(e) => updateRow(row.key, { estimated_hours: e.target.value })}
          />
          <p className={styles.lineItemAutoScheduleHint}>
            Optional override for this customer. Leave blank to use the default from{' '}
            <a href="/settings/services" className={styles.inlineLink}>
              Job types
            </a>
            .
          </p>
        </>
      ) : (
        <input
          name="line_estimated_hours"
          className={styles.visuallyHidden}
          value=""
          readOnly
          tabIndex={-1}
          aria-hidden
        />
      )}
      {showVisitCount ? (
        <>
          <label className={styles.label} htmlFor={`line_auto_schedule_count_${row.key}`}>
            Visits to schedule initially
          </label>
          <input
            id={`line_auto_schedule_count_${row.key}`}
            name="line_auto_schedule_visit_count"
            className={`${styles.input} ${styles.lineItemAutoScheduleCount}`}
            inputMode="numeric"
            min={1}
            max={52}
            placeholder={String(defaultAutoScheduleVisitCount(row.frequency))}
            value={row.auto_schedule_visit_count}
            onChange={(e) => updateRow(row.key, { auto_schedule_visit_count: e.target.value })}
          />
          <p className={styles.lineItemAutoScheduleHint}>
            For recurring lines, how many upcoming visits to book now (e.g. deep clean once, or 4
            weekly cleans).
          </p>
        </>
      ) : (
        <input
          name="line_auto_schedule_visit_count"
          className={styles.visuallyHidden}
          value=""
          readOnly
          tabIndex={-1}
          aria-hidden
        />
      )}
    </div>
  );
}

function catalogEntriesForProperty(
  catalog: JobTypeCatalogEntry[],
  propertyKind?: CustomerPropertyKind | null,
): JobTypeCatalogEntry[] {
  return catalog
    .filter((entry) => !propertyKind || entry.job_type === propertyKind)
    .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
}

function resolvedQuoteLineServiceLabel(
  row: QuoteLineItemDraft,
  catalog: JobTypeCatalogEntry[],
  propertyKind?: CustomerPropertyKind | null,
): string {
  const customTitle = row.display_title.trim();
  if (customTitle) return customTitle;
  const entry = findCatalogEntry(catalog, {
    serviceTemplateId: row.service_template_id || null,
    propertyKind,
  });
  return entry?.service_label ?? entry?.name ?? row.service_label.trim();
}

function lineCardTitle(
  row: QuoteLineItemDraft,
  catalog: JobTypeCatalogEntry[],
  propertyKind?: CustomerPropertyKind | null,
): string {
  const customTitle = row.display_title.trim();
  if (customTitle) return customTitle;
  const entry = findCatalogEntry(catalog, {
    serviceTemplateId: row.service_template_id || null,
    propertyKind,
  });
  return (entry?.name ?? entry?.service_label ?? row.service_label.trim()) || 'Service line';
}

function previewSqftLine(
  row: QuoteLineItemDraft,
  defaultSqft: number | null,
): SqftBidBreakdown | null {
  if (row.pricing_method !== 'per_sqft') return null;
  const rate = Number(row.sqft_rate_dollars.replace(/,/g, ''));
  if (!Number.isFinite(rate) || rate < 0 || !row.sqft_rate_dollars.trim()) return null;
  const resolvedSqft = resolveBillableSqft(row.billable_sqft, defaultSqft);
  if (!resolvedSqft.ok) return null;
  const sqft = resolvedSqft.sqft;
  const optional = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const value = Number(trimmed.replace(/,/g, ''));
    return Number.isFinite(value) && value > 0 ? value : null;
  };
  const result = computeSqftBid({
    rateCentsPerSqft: Math.round(rate * 100),
    sqft,
    frequency: row.frequency,
    timesPerWeek: optional(row.times_per_week),
    timesPerMonth: optional(row.times_per_month),
    productionSqftPerHour: optional(row.production_sqft_per_hour),
  });
  return result.ok ? result.breakdown : null;
}

function SqftBidInputs({
  row,
  updateRow,
  defaultSqft,
  enabled,
}: {
  row: QuoteLineItemDraft;
  updateRow: (key: string, patch: Partial<QuoteLineItemDraft>) => void;
  defaultSqft: number | null;
  enabled: boolean;
}) {
  const active = enabled && row.pricing_method === 'per_sqft';
  if (!active) {
    return (
      <>
        <input type="hidden" name="line_sqft_rate" value="" readOnly />
        <input type="hidden" name="line_billable_sqft" value="" readOnly />
        <input type="hidden" name="line_times_per_week" value="" readOnly />
        <input type="hidden" name="line_times_per_month" value="" readOnly />
        <input type="hidden" name="line_production_sqft_per_hour" value="" readOnly />
      </>
    );
  }

  const bid = previewSqftLine(row, defaultSqft);
  const sqftCheck = row.billable_sqft.trim() ? resolveBillableSqft(row.billable_sqft, null) : null;
  const sqftError = sqftCheck && !sqftCheck.ok ? sqftCheck.error : null;
  return (
    <div className={styles.lineItemCardGrid}>
      <div>
        <label className={styles.label} htmlFor={`line_sqft_rate_${row.key}`}>
          Rate per sq ft (USD)
        </label>
        <input
          id={`line_sqft_rate_${row.key}`}
          name="line_sqft_rate"
          className={styles.input}
          inputMode="decimal"
          value={row.sqft_rate_dollars}
          onChange={(e) => updateRow(row.key, { sqft_rate_dollars: e.target.value })}
        />
      </div>
      <div>
        <label className={styles.label} htmlFor={`line_billable_sqft_${row.key}`}>
          Cleanable sq ft
        </label>
        <input
          id={`line_billable_sqft_${row.key}`}
          name="line_billable_sqft"
          className={styles.input}
          inputMode="numeric"
          placeholder={defaultSqft != null ? String(defaultSqft) : '12000'}
          value={row.billable_sqft}
          onChange={(e) => updateRow(row.key, { billable_sqft: e.target.value })}
          aria-invalid={sqftError ? true : undefined}
          aria-describedby={sqftError ? `line_billable_sqft_error_${row.key}` : undefined}
        />
        {sqftError ? (
          <p id={`line_billable_sqft_error_${row.key}`} className={styles.hint} role="alert">
            {sqftError}
          </p>
        ) : null}
      </div>
      <div>
        <label className={styles.label} htmlFor={`line_times_week_${row.key}`}>
          Times per week
        </label>
        <input
          id={`line_times_week_${row.key}`}
          name="line_times_per_week"
          className={styles.input}
          inputMode="decimal"
          placeholder="Uses cadence"
          value={row.times_per_week}
          onChange={(e) => updateRow(row.key, { times_per_week: e.target.value })}
        />
      </div>
      <div>
        <label className={styles.label} htmlFor={`line_times_month_${row.key}`}>
          Times per month
        </label>
        <input
          id={`line_times_month_${row.key}`}
          name="line_times_per_month"
          className={styles.input}
          inputMode="decimal"
          placeholder="Optional"
          value={row.times_per_month}
          onChange={(e) => updateRow(row.key, { times_per_month: e.target.value })}
        />
      </div>
      <div>
        <label className={styles.label} htmlFor={`line_production_${row.key}`}>
          Sq ft per labor hour
        </label>
        <input
          id={`line_production_${row.key}`}
          name="line_production_sqft_per_hour"
          className={styles.input}
          inputMode="decimal"
          placeholder="Optional"
          value={row.production_sqft_per_hour}
          onChange={(e) => updateRow(row.key, { production_sqft_per_hour: e.target.value })}
        />
      </div>
      {bid ? (
        <div>
          <p className={styles.hint}>Commercial square-foot bid</p>
          <ul className={styles.hint}>
            {sqftBidSummaryLines(bid).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      ) : (
        <p className={styles.hint}>Enter a rate and square footage to price this commercial bid.</p>
      )}
    </div>
  );
}

function JobTypeFields({
  row,
  updateRow,
  layout,
  catalog,
  propertyKind,
  sqftBidsEnabled = false,
  defaultSqft = null,
  jobTypePrices,
  defaultBedrooms = null,
  defaultBathrooms = null,
  prefillPrices = false,
}: {
  row: QuoteLineItemDraft;
  updateRow: (key: string, patch: Partial<QuoteLineItemDraft>) => void;
  layout: 'grid' | 'cards';
  catalog: JobTypeCatalogEntry[];
  propertyKind?: CustomerPropertyKind | null;
  sqftBidsEnabled?: boolean;
  defaultSqft?: number | null;
  jobTypePrices?: Record<string, JobTypeQuotePrice>;
  defaultBedrooms?: number | null;
  defaultBathrooms?: number | null;
  prefillPrices?: boolean;
}) {
  const [priceHint, setPriceHint] = useState<string | null>(null);
  const jobTypes = catalogEntriesForProperty(catalog, propertyKind);
  const pricingOptions = QUOTE_LINE_PRICING_METHOD_OPTIONS.filter(
    (option) => option.value !== 'per_sqft' || sqftBidsEnabled,
  );
  const sqftBid = previewSqftLine(row, defaultSqft);
  const amountValue =
    row.pricing_method === 'per_sqft' && sqftBid
      ? (sqftBid.amountCents / 100).toFixed(2)
      : row.amount_dollars;
  const hiddenServiceLabel = resolvedQuoteLineServiceLabel(row, catalog, propertyKind);

  const jobTypeSelect = (
    <select
      id={layout === 'cards' ? `line_job_type_${row.key}` : undefined}
      name="line_service_template_id"
      className={styles.select}
      required
      value={row.service_template_id}
      onChange={(e) => {
        const service_template_id = e.target.value;
        const entry = findCatalogEntry(catalog, {
          serviceTemplateId: service_template_id,
          propertyKind,
        });
        const patch: Partial<QuoteLineItemDraft> = {
          service_template_id,
          service_label: entry?.service_label ?? entry?.name ?? '',
        };
        if (prefillPrices && entry && !row.amount_dollars.trim()) {
          const filled = quotePrefillFromJobType({
            entry,
            price: jobTypePrices?.[entry.id] ?? null,
            durationHours: entry.estimated_hours,
            sqft: defaultSqft,
            bedrooms: defaultBedrooms,
            bathrooms: defaultBathrooms,
          });
          patch.pricing_method = filled.pricing_method;
          patch.amount_dollars = filled.amount_dollars;
          patch.estimated_hours = filled.estimated_hours || row.estimated_hours;
          patch.sqft_rate_dollars = filled.sqft_rate_dollars;
          patch.billable_sqft = filled.billable_sqft;
          setPriceHint(filled.hint);
        } else {
          setPriceHint(null);
        }
        updateRow(row.key, patch);
      }}
      aria-label="Job type"
    >
      <option value="">Select job type…</option>
      {jobTypes.map((entry) => (
        <option key={entry.id} value={entry.id}>
          {entry.name}
        </option>
      ))}
    </select>
  );

  const displayTitleInput = (
    <input
      id={`line_display_title_${row.key}`}
      name="line_display_title"
      className={styles.input}
      placeholder={layout === 'grid' ? 'Optional' : 'Optional custom title on the quote'}
      value={row.display_title}
      onChange={(e) => updateRow(row.key, { display_title: e.target.value })}
      aria-label="Title on quote (optional)"
    />
  );

  const displayTitleField =
    layout === 'cards' ? (
      <>
        <label className={styles.label} htmlFor={`line_display_title_${row.key}`}>
          Title on quote (optional)
        </label>
        {displayTitleInput}
      </>
    ) : (
      displayTitleInput
    );

  const hiddenService = (
    <input type="hidden" name="line_service" value={hiddenServiceLabel} readOnly />
  );

  if (layout === 'cards') {
    return (
      <div className={styles.lineItemCardFields}>
        <label className={styles.label} htmlFor={`line_job_type_${row.key}`}>
          Job type
        </label>
        {jobTypeSelect}
        {priceHint ? <p className={styles.hint}>{priceHint}</p> : null}
        {displayTitleField}
        {hiddenService}
        <p className={styles.lineItemAutoScheduleHint}>
          The schedule uses the job type name. Add a custom title only if you want different wording
          on the quote.
        </p>
        <div className={styles.lineItemCardGrid}>
          <div>
            <label className={styles.label} htmlFor={`line_frequency_${row.key}`}>
              Cadence
            </label>
            <select
              id={`line_frequency_${row.key}`}
              name="line_frequency"
              className={styles.select}
              value={row.frequency}
              onChange={(e) => {
                const frequency = parseQuoteLineFrequency(e.target.value);
                updateRow(row.key, {
                  frequency,
                  frequency_detail: frequency === 'custom' ? row.frequency_detail : '',
                  auto_schedule_visit_count:
                    row.auto_schedule_on_accept && isRecurringQuoteLineFrequency(frequency)
                      ? row.auto_schedule_visit_count ||
                        String(defaultAutoScheduleVisitCount(frequency))
                      : '',
                });
              }}
            >
              {QUOTE_LINE_FREQUENCY_OPTIONS.map(({ value, label }) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={styles.label} htmlFor={`line_amount_${row.key}`}>
              List price ($)
            </label>
            <input
              id={`line_amount_${row.key}`}
              name="line_amount"
              className={styles.input}
              inputMode="decimal"
              placeholder="0.00"
              value={amountValue}
              readOnly={row.pricing_method === 'per_sqft'}
              onChange={(e) => updateRow(row.key, { amount_dollars: e.target.value })}
            />
          </div>
        </div>
        {row.frequency === 'custom' ? (
          <>
            <label className={styles.label} htmlFor={`line_detail_${row.key}`}>
              Cadence detail
            </label>
            <input
              id={`line_detail_${row.key}`}
              name="line_frequency_detail"
              className={styles.input}
              placeholder="e.g. Every other Thursday"
              value={row.frequency_detail}
              onChange={(e) => updateRow(row.key, { frequency_detail: e.target.value })}
            />
          </>
        ) : (
          <input
            name="line_frequency_detail"
            className={styles.visuallyHidden}
            value=""
            readOnly
            tabIndex={-1}
            aria-hidden
          />
        )}
        <div className={styles.lineItemCardGrid}>
          <div>
            <label className={styles.label} htmlFor={`line_disc_kind_${row.key}`}>
              Line discount
            </label>
            <select
              id={`line_disc_kind_${row.key}`}
              name="line_discount_kind"
              className={styles.select}
              value={row.line_discount_kind}
              onChange={(e) => {
                const line_discount_kind = e.target.value as QuoteLineDiscountKind;
                updateRow(row.key, {
                  line_discount_kind,
                  line_discount_input: line_discount_kind === 'none' ? '' : row.line_discount_input,
                });
              }}
            >
              {QUOTE_LINE_DISCOUNT_OPTIONS.map(({ value, label }) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={styles.label} htmlFor={`line_disc_val_${row.key}`}>
              Discount value
            </label>
            <input
              id={`line_disc_val_${row.key}`}
              name="line_discount_input"
              className={styles.input}
              inputMode="decimal"
              placeholder={
                row.line_discount_kind === 'percent'
                  ? '%'
                  : row.line_discount_kind === 'fixed_cents'
                    ? '$'
                    : '—'
              }
              value={row.line_discount_input}
              onChange={(e) => updateRow(row.key, { line_discount_input: e.target.value })}
              readOnly={row.line_discount_kind === 'none'}
            />
          </div>
        </div>
        <div className={styles.lineItemCardGrid}>
          <div>
            <label className={styles.label} htmlFor={`line_pricing_method_${row.key}`}>
              Pricing method
            </label>
            <select
              id={`line_pricing_method_${row.key}`}
              name="line_pricing_method"
              className={styles.select}
              value={row.pricing_method}
              onChange={(e) =>
                updateRow(row.key, {
                  pricing_method: e.target.value as QuoteLinePricingMethod,
                })
              }
            >
              {pricingOptions.map(({ value, label }) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>
        </div>
        <SqftBidInputs
          row={row}
          updateRow={updateRow}
          defaultSqft={defaultSqft}
          enabled={sqftBidsEnabled}
        />
      </div>
    );
  }

  return (
    <>
      {jobTypeSelect}
      {priceHint ? <p className={styles.hint}>{priceHint}</p> : null}
      {displayTitleField}
      {hiddenService}
      <select
        name="line_frequency"
        className={styles.select}
        value={row.frequency}
        onChange={(e) => {
          const frequency = parseQuoteLineFrequency(e.target.value);
          updateRow(row.key, {
            frequency,
            frequency_detail: frequency === 'custom' ? row.frequency_detail : '',
            auto_schedule_visit_count:
              row.auto_schedule_on_accept && isRecurringQuoteLineFrequency(frequency)
                ? row.auto_schedule_visit_count || String(defaultAutoScheduleVisitCount(frequency))
                : '',
          });
        }}
        aria-label="Cadence"
      >
        {QUOTE_LINE_FREQUENCY_OPTIONS.map(({ value, label }) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
      <input
        name="line_frequency_detail"
        className={
          row.frequency === 'custom' ? styles.input : `${styles.input} ${styles.visuallyHidden}`
        }
        placeholder={row.frequency === 'custom' ? 'e.g. Every other Thursday' : ''}
        value={row.frequency_detail}
        onChange={(e) => updateRow(row.key, { frequency_detail: e.target.value })}
        tabIndex={row.frequency === 'custom' ? 0 : -1}
        readOnly={row.frequency !== 'custom'}
        aria-label="Cadence detail"
      />
      <input
        name="line_amount"
        className={styles.input}
        inputMode="decimal"
        placeholder="0.00"
        value={amountValue}
        readOnly={row.pricing_method === 'per_sqft'}
        onChange={(e) => updateRow(row.key, { amount_dollars: e.target.value })}
        aria-label="Line list amount USD"
      />
      <select
        name="line_discount_kind"
        className={styles.select}
        value={row.line_discount_kind}
        onChange={(e) => {
          const line_discount_kind = e.target.value as QuoteLineDiscountKind;
          updateRow(row.key, {
            line_discount_kind,
            line_discount_input: line_discount_kind === 'none' ? '' : row.line_discount_input,
          });
        }}
        aria-label="Line discount type"
      >
        {QUOTE_LINE_DISCOUNT_OPTIONS.map(({ value, label }) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
      <input
        name="line_discount_input"
        className={styles.input}
        inputMode="decimal"
        placeholder={
          row.line_discount_kind === 'percent'
            ? '%'
            : row.line_discount_kind === 'fixed_cents'
              ? '$'
              : '—'
        }
        value={row.line_discount_input}
        onChange={(e) => updateRow(row.key, { line_discount_input: e.target.value })}
        readOnly={row.line_discount_kind === 'none'}
        aria-label="Line discount value"
      />
      <input
        type="hidden"
        name="line_pricing_method"
        value={
          sqftBidsEnabled
            ? row.pricing_method
            : row.pricing_method === 'per_sqft'
              ? 'flat'
              : row.pricing_method
        }
        readOnly
        aria-hidden
      />
      <SqftBidInputs
        row={row}
        updateRow={updateRow}
        defaultSqft={defaultSqft}
        enabled={sqftBidsEnabled}
      />
    </>
  );
}

export function QuoteLineItemsEditor({
  initialRows,
  layout = 'grid',
  rows: controlledRows,
  onRowsChange,
  hideLegend = false,
  rowsRevision,
  jobTypeCatalog = [],
  quotePropertyKind = null,
  autoScheduleEnabled = false,
  sqftBidsEnabled = false,
  defaultSqft = null,
  jobTypePrices,
  defaultBedrooms = null,
  defaultBathrooms = null,
  prefillPrices = false,
}: {
  initialRows?: QuoteLineItemRow[] | null;
  layout?: 'grid' | 'cards';
  rows?: QuoteLineItemDraft[];
  onRowsChange?: (rows: QuoteLineItemDraft[]) => void;
  hideLegend?: boolean;
  /** Bump after a successful save to reload rows from `initialRows` without remounting the parent form. */
  rowsRevision?: number;
  jobTypeCatalog?: JobTypeCatalogEntry[];
  quotePropertyKind?: CustomerPropertyKind | null;
  autoScheduleEnabled?: boolean;
  /** Commercial segment and a commercial property. Hides per-sq-ft pricing otherwise. */
  sqftBidsEnabled?: boolean;
  defaultSqft?: number | null;
  jobTypePrices?: Record<string, JobTypeQuotePrice>;
  defaultBedrooms?: number | null;
  defaultBathrooms?: number | null;
  /** New quotes only. Existing quotes keep their saved prices. */
  prefillPrices?: boolean;
}) {
  const [internalRows, setInternalRows] = useState<QuoteLineItemDraft[]>(() => {
    const fromDb = draftsFromQuoteLineRows(initialRows ?? null);
    return fromDb.length > 0 ? fromDb : [createEmptyQuoteLineDraft()];
  });

  const controlled = controlledRows !== undefined && onRowsChange !== undefined;
  const rows = controlled ? controlledRows : internalRows;

  useEffect(() => {
    if (controlled || !rowsRevision) return;
    const fromDb = draftsFromQuoteLineRows(initialRows ?? null);
    setInternalRows(fromDb.length > 0 ? fromDb : [createEmptyQuoteLineDraft()]);
  }, [rowsRevision, controlled, initialRows]);

  const setRows = useCallback(
    (updater: QuoteLineItemDraft[] | ((prev: QuoteLineItemDraft[]) => QuoteLineItemDraft[])) => {
      if (controlled) {
        const next = typeof updater === 'function' ? updater(controlledRows) : updater;
        onRowsChange(next);
      } else {
        setInternalRows(updater);
      }
    },
    [controlled, controlledRows, onRowsChange],
  );

  useEffect(() => {
    if (!quotePropertyKind || jobTypeCatalog.length === 0) return;
    setRows((prev) => {
      let changed = false;
      const next = prev.map((row) => {
        if (!row.service_template_id && !row.service_label.trim()) return row;
        const match = jobTypeTemplateForKind(jobTypeCatalog, {
          serviceTemplateId: row.service_template_id || null,
          serviceLabel: row.service_label,
          propertyKind: quotePropertyKind,
        });
        if (match) {
          if (match.id === row.service_template_id) return row;
          changed = true;
          return {
            ...row,
            service_template_id: match.id,
            service_label: row.service_label.trim() || match.service_label,
          };
        }
        if (!row.service_template_id) return row;
        changed = true;
        return { ...row, service_template_id: '' };
      });
      return changed ? next : prev;
    });
  }, [quotePropertyKind, jobTypeCatalog, setRows]);

  const updateRow = useCallback(
    (key: string, patch: Partial<QuoteLineItemDraft>) => {
      setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
    },
    [setRows],
  );

  const addRow = useCallback(() => {
    setRows((prev) => [...prev, createEmptyQuoteLineDraft()]);
  }, [setRows]);

  const removeRow = useCallback(
    (key: string) => {
      setRows((prev) => {
        if (prev.length <= 1) {
          return [createEmptyQuoteLineDraft()];
        }
        return prev.filter((r) => r.key !== key);
      });
    },
    [setRows],
  );

  return (
    <fieldset className={styles.lineItemsFieldset}>
      {!hideLegend ? (
        <>
          <legend className={styles.lineItemsLegend}>Services &amp; pricing</legend>
          <p className={styles.lineItemsIntro}>
            Add one row per priced service. Pick a job type from your catalog, optionally customize
            the title on the quote, and flag lines to auto-schedule when the customer accepts.
          </p>
        </>
      ) : null}

      {layout === 'grid' ? (
        <>
          <div className={styles.lineItemsHeaderRow} aria-hidden="true">
            <span className={styles.lineItemsHeaderCell}>Job type</span>
            <span className={styles.lineItemsHeaderCell}>Quote title</span>
            <span className={styles.lineItemsHeaderCell}>Cadence</span>
            <span className={styles.lineItemsHeaderCell}>Cadence detail</span>
            <span className={styles.lineItemsHeaderCell}>List ($)</span>
            <span className={styles.lineItemsHeaderCell}>Line disc.</span>
            <span className={styles.lineItemsHeaderCell}>Disc. value</span>
            <span className={styles.lineItemsHeaderCellAction} />
          </div>
          <div className={styles.lineItemsRows}>
            {rows.map((row) => (
              <div key={row.key} className={styles.lineItemRowGroup}>
                <div className={styles.lineItemRow}>
                  <JobTypeFields
                    row={row}
                    updateRow={updateRow}
                    layout="grid"
                    catalog={jobTypeCatalog}
                    propertyKind={quotePropertyKind}
                    sqftBidsEnabled={sqftBidsEnabled}
                    defaultSqft={defaultSqft}
                    jobTypePrices={jobTypePrices}
                    defaultBedrooms={defaultBedrooms}
                    defaultBathrooms={defaultBathrooms}
                    prefillPrices={prefillPrices}
                  />
                  <div className={styles.lineItemActions}>
                    <button
                      type="button"
                      className={styles.lineItemIconButton}
                      onClick={() => removeRow(row.key)}
                      aria-label="Remove service row"
                    >
                      <Trash2 size={18} aria-hidden />
                    </button>
                  </div>
                </div>
                <AutoScheduleFields
                  row={row}
                  updateRow={updateRow}
                  catalogDefaultHours={catalogDefaultHoursForRow(
                    row,
                    jobTypeCatalog,
                    quotePropertyKind,
                  )}
                  autoScheduleEnabled={autoScheduleEnabled}
                />
              </div>
            ))}
          </div>
        </>
      ) : (
        <div className={styles.lineItemCards}>
          {rows.map((row) => (
            <div key={row.key} className={styles.lineItemCard}>
              <div className={styles.lineItemCardHeader}>
                <strong>{lineCardTitle(row, jobTypeCatalog, quotePropertyKind)}</strong>
                <button
                  type="button"
                  className={styles.lineItemIconButton}
                  onClick={() => removeRow(row.key)}
                  aria-label="Remove service row"
                >
                  <Trash2 size={18} aria-hidden />
                </button>
              </div>
              <JobTypeFields
                row={row}
                updateRow={updateRow}
                layout="cards"
                catalog={jobTypeCatalog}
                propertyKind={quotePropertyKind}
                sqftBidsEnabled={sqftBidsEnabled}
                defaultSqft={defaultSqft}
                jobTypePrices={jobTypePrices}
                defaultBedrooms={defaultBedrooms}
                defaultBathrooms={defaultBathrooms}
                prefillPrices={prefillPrices}
              />
              <AutoScheduleFields
                row={row}
                updateRow={updateRow}
                catalogDefaultHours={catalogDefaultHoursForRow(
                  row,
                  jobTypeCatalog,
                  quotePropertyKind,
                )}
                autoScheduleEnabled={autoScheduleEnabled}
              />
            </div>
          ))}
        </div>
      )}

      <button type="button" className={styles.lineItemAddButton} onClick={addRow}>
        <Plus size={18} aria-hidden />
        Add service
      </button>
    </fieldset>
  );
}
