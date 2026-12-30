import {
  indexScheduleImportCustomers,
  matchScheduleImportCustomer,
  matchScheduleImportProperty,
} from '@/lib/tenant/scheduleImport/matchExisting';
import type { ExistingScheduleCustomer } from '@/lib/tenant/scheduleImport/types';
import { formatUsdFromCents } from '@/lib/format/money';
import {
  jobberQuoteTotalIsUncertain,
  JOBBER_QUOTE_TOTAL_UNCERTAIN_REASON,
} from '@/lib/tenant/billingImport/jobberQuoteTotals';
import {
  decideInvoiceStatus,
  decideQuoteStatus,
  invoiceAmounts,
} from '@/lib/tenant/billingImport/status';
import type {
  BillingImportDisposition,
  BillingImportDraft,
  BillingImportKind,
  BillingImportPlanOptions,
  BillingImportSource,
  ExistingImportedInvoice,
  ExistingImportedQuote,
  ExistingNativeInvoice,
  ExistingNativeQuote,
} from '@/lib/tenant/billingImport/types';

export type BillingCustomer = ExistingScheduleCustomer & {
  status: string;
  displayName: string;
  eligibleForQuote: boolean;
  consultationBlocked: boolean;
};

function skip(
  draft: BillingImportDraft,
  reason: string,
  extra: Partial<BillingImportDisposition> = {},
): BillingImportDisposition {
  return {
    draft: { ...draft, selected: false },
    action: 'skip',
    skipReason: reason,
    matchedCustomerId: extra.matchedCustomerId ?? null,
    matchedCustomerName: extra.matchedCustomerName ?? null,
    matchedPropertyId: extra.matchedPropertyId ?? null,
    importStatus: null,
    remainingCents: extra.remainingCents ?? null,
    paidCents: extra.paidCents ?? null,
  };
}

function draftSignature(draft: BillingImportDraft): string {
  return [
    draft.importedId ?? '',
    draft.fullName ?? '',
    draft.email ?? '',
    String(draft.totalCents ?? ''),
    String(draft.balanceCents ?? ''),
    String(draft.paidCents ?? ''),
    draft.statusRaw,
    draft.title,
  ].join('|');
}

function conflictingIds(drafts: BillingImportDraft[]): Set<string> {
  const groups = new Map<string, BillingImportDraft[]>();
  for (const draft of drafts) {
    if (draft.error || !draft.importedId) continue;
    const list = groups.get(draft.importedId) ?? [];
    list.push(draft);
    groups.set(draft.importedId, list);
  }
  const conflicts = new Set<string>();
  for (const [id, rows] of groups) {
    if (rows.length < 2) continue;
    const first = draftSignature(rows[0]!);
    if (rows.some((row) => draftSignature(row) !== first)) conflicts.add(id);
  }
  return conflicts;
}

function addDays(iso: string, days: number): string {
  const date = new Date(iso);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString();
}

function formatImportedTotal(cents: number | null): string {
  return cents == null ? 'the file total' : formatUsdFromCents(cents);
}

function matchBillingImportProperty(
  customer: BillingCustomer,
  draft: BillingImportDraft,
): { propertyId: string | null; reason: string | null; detail: string | null } {
  const street = (draft.street ?? '').trim();
  if (!street && customer.properties.length === 0) {
    return { propertyId: null, reason: null, detail: null };
  }
  return matchScheduleImportProperty(customer, {
    street: draft.street,
    postalCode: draft.postalCode,
  });
}

export function disposeBillingImportDrafts(params: {
  kind: BillingImportKind;
  source: BillingImportSource;
  drafts: BillingImportDraft[];
  customers: BillingCustomer[];
  importedQuotes: ExistingImportedQuote[];
  importedInvoices: ExistingImportedInvoice[];
  nativeQuotes: ExistingNativeQuote[];
  nativeInvoices: ExistingNativeInvoice[];
  options: BillingImportPlanOptions;
  now?: Date;
}): BillingImportDisposition[] {
  const index = indexScheduleImportCustomers(params.customers);
  const byId = new Map(params.customers.map((row) => [row.customerId, row]));
  const seen = new Map<string, number>();
  const conflicts = conflictingIds(params.drafts);
  const importedQuotes = new Map(
    params.importedQuotes
      .filter((row) => row.importedSource === params.source)
      .map((row) => [row.importedQuoteId, row]),
  );
  const importedInvoices = new Map(
    params.importedInvoices
      .filter((row) => row.importedSource === params.source)
      .map((row) => [row.importedInvoiceId, row]),
  );

  return params.drafts.map((draft) => {
    if (draft.error) return skip(draft, draft.error);
    if (!draft.selected) return skip(draft, 'Unchecked in preview.');
    if (draft.importedId && conflicts.has(draft.importedId)) {
      return skip(draft, 'This number conflicts with another row in the file.');
    }
    if (draft.importedId) {
      if (seen.has(draft.importedId)) {
        return skip(draft, 'This row is a duplicate of an earlier row in the file.');
      }
      seen.set(draft.importedId, draft.sourceRow);
    }

    const matched = matchScheduleImportCustomer(
      {
        customerExternalRef: draft.customerExternalId,
        email: draft.email,
        phone: draft.phone,
        lastName: draft.lastName,
        firstName: draft.firstName,
        fullName: draft.fullName,
        street: draft.street,
      },
      index,
    );
    if (matched.ambiguous) return skip(draft, 'More than one customer matches this row.');
    if (!matched.customer) return skip(draft, 'No matching customer. Import customers first.');
    const customer = byId.get(matched.customer.customerId);
    if (!customer || customer.status !== 'active') {
      return skip(draft, 'Only active customers can receive imported quotes or invoices.');
    }

    const property = matchBillingImportProperty(customer, draft);
    if (property.reason) {
      return skip(draft, property.detail ?? 'No matching service address.', {
        matchedCustomerId: customer.customerId,
        matchedCustomerName: customer.displayName,
      });
    }

    if (params.kind === 'quote') {
      if (!customer.eligibleForQuote) {
        return skip(draft, 'This customer is not eligible for a new quote.', {
          matchedCustomerId: customer.customerId,
          matchedCustomerName: customer.displayName,
        });
      }
      if ((draft.collectedDepositCents ?? 0) > 0) {
        return skip(draft, 'Quotes with a collected deposit need manual handling.', {
          matchedCustomerId: customer.customerId,
          matchedCustomerName: customer.displayName,
        });
      }
      const decided = decideQuoteStatus({
        source: params.source,
        statusRaw: draft.statusRaw,
        validUntil: draft.validUntil,
        includeDraftQuotes: params.options.includeDraftQuotes,
        saveAsDrafts: params.options.saveQuotesAsDrafts,
        now: params.now,
      });
      if (decided.action === 'skip') {
        return skip(draft, decided.reason, {
          matchedCustomerId: customer.customerId,
          matchedCustomerName: customer.displayName,
        });
      }
      const existing = draft.importedId ? importedQuotes.get(draft.importedId) : undefined;
      if (existing) {
        const changed =
          existing.amountCents != null &&
          draft.totalCents != null &&
          existing.amountCents !== draft.totalCents;
        return skip(
          draft,
          changed
            ? 'That imported quote is already in this workspace. The saved total differs from this file.'
            : 'That imported quote is already in this workspace.',
          {
            matchedCustomerId: customer.customerId,
            matchedCustomerName: customer.displayName,
          },
        );
      }
      const native = params.nativeQuotes.find(
        (row) =>
          row.customerId === customer.customerId &&
          row.amountCents === draft.totalCents &&
          ((draft.title && row.title === draft.title) ||
            (draft.validUntil && row.validUntil === draft.validUntil)),
      );
      const warnings = [...draft.warnings];
      if ((draft.taxCents ?? 0) > 0 || (draft.discountCents ?? 0) > 0) {
        warnings.push(
          'This quote had tax or a discount. The imported quote keeps one flat line for the final total.',
        );
      }
      if ((draft.requiredDepositCents ?? 0) > 0) {
        warnings.push(
          'This quote required a deposit. cleanScheduler quotes do not store a required deposit.',
        );
      }
      if (native) {
        warnings.push(
          'A native quote already has the same customer, amount, and title or expiry. This row stays unchecked.',
        );
      }
      const jobberUncertain = jobberQuoteTotalIsUncertain({
        source: params.source,
        taxCents: draft.taxCents,
        discountCents: draft.discountCents,
        taxPercent: draft.taxPercent,
      });
      if (jobberUncertain) {
        warnings.push(
          `${JOBBER_QUOTE_TOTAL_UNCERTAIN_REASON} The imported total will be ${formatImportedTotal(draft.totalCents)}.`,
        );
      }
      let status = decided.status;
      let selected =
        !decided.unchecked && !native && !jobberUncertain && (draft.requiredDepositCents ?? 0) <= 0;
      if (customer.consultationBlocked && status === 'sent') {
        status = 'draft';
        selected = false;
        warnings.push(
          'A consultation is still required before this quote can be sent. It is offered as a draft.',
        );
      }
      if (draft.explicitSelected) selected = draft.selected;
      if (decided.reason) warnings.push(decided.reason);
      return {
        draft: { ...draft, selected, warnings },
        action: 'create',
        skipReason: selected
          ? null
          : (warnings.find(
              (item) =>
                item.includes('Jobber') ||
                item.includes('consultation') ||
                item.includes('native') ||
                item.includes('deposit') ||
                item.includes('draft'),
            ) ??
            warnings[warnings.length - 1] ??
            'Unchecked in preview.'),
        matchedCustomerId: customer.customerId,
        matchedCustomerName: customer.displayName,
        matchedPropertyId: property.propertyId,
        importStatus: status,
        remainingCents: draft.totalCents,
        paidCents: 0,
      };
    }

    const amounts = invoiceAmounts({
      totalCents: draft.totalCents ?? 0,
      balanceCents: draft.balanceCents,
      paidCents: draft.paidCents,
    });
    if (!amounts.ok) {
      return skip(draft, amounts.reason, {
        matchedCustomerId: customer.customerId,
        matchedCustomerName: customer.displayName,
      });
    }
    const decided = decideInvoiceStatus({
      source: params.source,
      statusRaw: draft.statusRaw,
      jobStatus: draft.jobStatus,
      finished: draft.finished,
      paymentStatus: draft.paymentStatus,
      invoiceSent: draft.invoiceSent,
      remainingCents: amounts.remainingCents,
    });
    if (decided.action === 'skip') {
      return skip(draft, decided.reason, {
        matchedCustomerId: customer.customerId,
        matchedCustomerName: customer.displayName,
        remainingCents: amounts.remainingCents,
        paidCents: amounts.paidCents,
      });
    }
    const existing = draft.importedId ? importedInvoices.get(draft.importedId) : undefined;
    if (existing) {
      const changed =
        existing.amountCents !== draft.totalCents || existing.amountPaidCents !== amounts.paidCents;
      return skip(
        draft,
        changed
          ? 'That imported invoice is already in this workspace. The saved balance differs from this file.'
          : 'That imported invoice is already in this workspace.',
        {
          matchedCustomerId: customer.customerId,
          matchedCustomerName: customer.displayName,
        },
      );
    }

    let dueDate = draft.dueDate;
    const warnings = [...draft.warnings];
    if (!dueDate) {
      if (params.options.dueDateDays == null) {
        return skip(draft, 'Choose a due-date rule for invoices that have no due date.', {
          matchedCustomerId: customer.customerId,
          matchedCustomerName: customer.displayName,
          remainingCents: amounts.remainingCents,
          paidCents: amounts.paidCents,
        });
      }
      dueDate = addDays(draft.createdAt ?? new Date().toISOString(), params.options.dueDateDays);
      warnings.push(`Due date set to ${dueDate.slice(0, 10)} from the chosen rule.`);
    }
    const native = params.nativeInvoices.find(
      (row) =>
        row.customerId === customer.customerId &&
        row.amountCents === draft.totalCents &&
        ((draft.title && row.title === draft.title) || (dueDate && row.dueDate === dueDate)),
    );
    if (native) {
      warnings.push(
        'A native invoice already has the same customer, amount, and due date or title. This row stays unchecked.',
      );
    }
    if (decided.reason) warnings.push(decided.reason);
    warnings.push(
      'Imported invoices appear for the customer immediately. Stop collecting them in the old system.',
    );
    let selected = !decided.unchecked && !native;
    if (draft.explicitSelected) selected = draft.selected;
    return {
      draft: { ...draft, selected, warnings, dueDate },
      action: 'create',
      skipReason: selected
        ? null
        : (warnings.find(
            (item) =>
              item.includes('unchecked') ||
              item.includes('Unchecked') ||
              item.includes('Invoice Sent') ||
              item.includes('native'),
          ) ?? 'Unchecked in preview.'),
      matchedCustomerId: customer.customerId,
      matchedCustomerName: customer.displayName,
      matchedPropertyId: property.propertyId,
      importStatus: 'open',
      remainingCents: amounts.remainingCents,
      paidCents: amounts.paidCents,
    };
  });
}

export function billingSkipReasonLabel(reason: string | null): string {
  return reason ?? 'Skipped';
}
