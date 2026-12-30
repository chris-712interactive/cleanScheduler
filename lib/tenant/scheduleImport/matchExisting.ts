import { calendarDateKeyInTimeZone } from '@/lib/datetime/tenantCalendarDay';
import { seriesOccurrenceStarts } from '@/lib/schedule/recurringSeriesSplit';
import { normalizePhoneToE164 } from '@/lib/sms/normalizePhoneNumber';
import { collapseWhitespace, propertyAddressKey } from '@/lib/tenant/customerImport/normalize';
import {
  addMinutesIso,
  defaultDurationMinutes,
  isCancelledStatus,
  isCompletedStatus,
  localDateTimeToIso,
  parseDurationMinutes,
  parseMoneyCents,
  rruleFromFrequency,
  splitDateAndTime,
} from '@/lib/tenant/scheduleImport/parseValues';
import type {
  ExistingScheduleCustomer,
  ExistingScheduleSeries,
  ExistingScheduleVisit,
  ScheduleImportDisposition,
  ScheduleImportDraft,
  ScheduleImportSkipReason,
} from '@/lib/tenant/scheduleImport/types';

function emailKey(email: string | null | undefined): string | null {
  const value = email?.trim().toLowerCase() ?? '';
  return value || null;
}

function lastNameKey(lastName: string | null | undefined): string {
  return collapseWhitespace(lastName ?? '').toLowerCase();
}

function nameKey(
  firstName: string | null | undefined,
  lastName: string | null | undefined,
): string {
  return collapseWhitespace(`${firstName ?? ''} ${lastName ?? ''}`).toLowerCase();
}

function customerDisplay(draft: ScheduleImportDraft): string {
  return (
    draft.fullName ||
    [draft.firstName, draft.lastName].filter(Boolean).join(' ') ||
    draft.email ||
    'Unknown customer'
  );
}

function skip(
  draft: ScheduleImportDraft,
  reason: ScheduleImportSkipReason,
  detail: string,
  matchedCustomerId: string | null = null,
): ScheduleImportDisposition {
  return {
    draft: { ...draft, skipReason: reason, skipDetail: detail },
    action: 'skip',
    skipReason: reason,
    skipDetail: detail,
    matchedCustomerId,
    matchedPropertyId: null,
    startsAt: null,
    endsAt: null,
    durationMinutes: null,
    amountCents: null,
    rruleDefinition: null,
    notes: null,
  };
}

function uniqueMatch(matches: ExistingScheduleCustomer[]): {
  customer: ExistingScheduleCustomer | null;
  ambiguous: boolean;
} {
  const unique = [...new Map(matches.map((row) => [row.customerId, row])).values()];
  if (unique.length > 1) return { customer: null, ambiguous: true };
  return { customer: unique[0] ?? null, ambiguous: false };
}

export type CustomerIndex = {
  byRef: Map<string, ExistingScheduleCustomer[]>;
  byEmail: Map<string, ExistingScheduleCustomer[]>;
  byPhoneLast: Map<string, ExistingScheduleCustomer[]>;
  byName: Map<string, ExistingScheduleCustomer[]>;
};

function pushIndex(
  map: Map<string, ExistingScheduleCustomer[]>,
  key: string,
  customer: ExistingScheduleCustomer,
) {
  if (!key) return;
  const list = map.get(key);
  if (list) list.push(customer);
  else map.set(key, [customer]);
}

function indexCustomers(existing: ExistingScheduleCustomer[]): CustomerIndex {
  const index: CustomerIndex = {
    byRef: new Map(),
    byEmail: new Map(),
    byPhoneLast: new Map(),
    byName: new Map(),
  };
  for (const customer of existing) {
    if (customer.externalRef) {
      pushIndex(index.byRef, customer.externalRef, customer);
      let from = 0;
      while (from < customer.externalRef.length) {
        const colon = customer.externalRef.indexOf(':', from);
        if (colon < 0) break;
        pushIndex(index.byRef, customer.externalRef.slice(colon + 1), customer);
        from = colon + 1;
      }
    }
    const email = emailKey(customer.email);
    if (email) pushIndex(index.byEmail, email, customer);
    const phone = customer.phone ? (normalizePhoneToE164(customer.phone) ?? customer.phone) : null;
    const last = lastNameKey(customer.lastName);
    if (phone && last) pushIndex(index.byPhoneLast, `${phone}|${last}`, customer);
    const full =
      nameKey(customer.firstName, customer.lastName) ||
      collapseWhitespace(`${customer.firstName ?? ''} ${customer.lastName ?? ''}`).toLowerCase();
    if (full) pushIndex(index.byName, full, customer);
  }
  return index;
}

export function indexScheduleImportCustomers(existing: ExistingScheduleCustomer[]): CustomerIndex {
  return indexCustomers(existing);
}

export function matchScheduleImportCustomer(
  draft: Pick<
    ScheduleImportDraft,
    'customerExternalRef' | 'email' | 'phone' | 'lastName' | 'firstName' | 'fullName' | 'street'
  >,
  index: CustomerIndex,
): { customer: ExistingScheduleCustomer | null; ambiguous: boolean } {
  return matchCustomer(draft as ScheduleImportDraft, index);
}

export function matchScheduleImportProperty(
  customer: ExistingScheduleCustomer,
  draft: Pick<ScheduleImportDraft, 'street' | 'postalCode'>,
): { propertyId: string | null; reason: ScheduleImportSkipReason | null; detail: string | null } {
  return matchProperty(customer, draft as ScheduleImportDraft);
}

function matchCustomer(
  draft: ScheduleImportDraft,
  index: CustomerIndex,
): { customer: ExistingScheduleCustomer | null; ambiguous: boolean } {
  if (draft.customerExternalRef) {
    const byRef = uniqueMatch([
      ...(index.byRef.get(draft.customerExternalRef) ?? []),
      ...(index.byRef.get(`jobber:${draft.customerExternalRef}`) ?? []),
    ]);
    if (byRef.customer || byRef.ambiguous) return byRef;
  }
  const email = emailKey(draft.email);
  if (email) {
    const byEmail = uniqueMatch(index.byEmail.get(email) ?? []);
    if (byEmail.customer || byEmail.ambiguous) return byEmail;
  }
  const phone = draft.phone ? (normalizePhoneToE164(draft.phone) ?? draft.phone) : null;
  const last = lastNameKey(draft.lastName);
  if (phone && last) {
    const byPhone = uniqueMatch(index.byPhoneLast.get(`${phone}|${last}`) ?? []);
    if (byPhone.customer || byPhone.ambiguous) return byPhone;
  }
  const full =
    nameKey(draft.firstName, draft.lastName) ||
    collapseWhitespace(draft.fullName ?? '').toLowerCase();
  const street = collapseWhitespace(draft.street ?? '').toLowerCase();
  if (full && street) {
    return uniqueMatch(
      (index.byName.get(full) ?? []).filter((row) =>
        row.properties.some(
          (property) => collapseWhitespace(property.addressLine1 ?? '').toLowerCase() === street,
        ),
      ),
    );
  }
  return { customer: null, ambiguous: false };
}

function matchProperty(
  customer: ExistingScheduleCustomer,
  draft: ScheduleImportDraft,
): { propertyId: string | null; reason: ScheduleImportSkipReason | null; detail: string | null } {
  const street = collapseWhitespace(draft.street ?? '');
  if (street) {
    const incomingZip = (draft.postalCode ?? '').replace(/\D/g, '').slice(0, 5);
    const matches = customer.properties.filter((property) => {
      const sameStreet =
        collapseWhitespace(property.addressLine1 ?? '').toLowerCase() === street.toLowerCase();
      if (!sameStreet) return false;
      const existingZip = (property.postalCode ?? '').replace(/\D/g, '').slice(0, 5);
      if (incomingZip && existingZip) {
        return (
          propertyAddressKey(street, draft.postalCode) ===
          propertyAddressKey(property.addressLine1, property.postalCode)
        );
      }
      return true;
    });
    const unique = [...new Map(matches.map((row) => [row.propertyId, row])).values()];
    if (unique.length > 1) {
      return {
        propertyId: null,
        reason: 'ambiguous_property',
        detail: 'More than one service address matches this street.',
      };
    }
    if (unique[0]) return { propertyId: unique[0].propertyId, reason: null, detail: null };
    return {
      propertyId: null,
      reason: 'unmatched_property',
      detail: 'No matching service address for this customer.',
    };
  }
  if (customer.properties.length === 1) {
    return { propertyId: customer.properties[0]!.propertyId, reason: null, detail: null };
  }
  if (customer.properties.length === 0) {
    return {
      propertyId: null,
      reason: 'unmatched_property',
      detail: 'This customer has no service address.',
    };
  }
  const primary = customer.properties.find((property) => property.isPrimary);
  if (primary && customer.properties.length > 1 && !street) {
    return {
      propertyId: null,
      reason: 'unmatched_property',
      detail: 'This customer has more than one service address, and the row has no street.',
    };
  }
  return {
    propertyId: null,
    reason: 'unmatched_property',
    detail: 'Could not match a service address.',
  };
}

function visitNotes(draft: ScheduleImportDraft): string | null {
  const parts = [
    draft.notes,
    draft.assignedTo ? `Imported cleaner: ${draft.assignedTo}` : null,
    draft.defaultedStartTime ? 'Start time defaulted to 9:00 AM.' : null,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join('\n') : null;
}

function seriesDateKeys(
  series: ExistingScheduleSeries[],
  customerId: string,
  propertyId: string | null,
  timeZone: string,
  from: Date,
  until: Date,
): Set<string> {
  const keys = new Set<string>();
  for (const rule of series) {
    if (!rule.isActive || !rule.importedAt) continue;
    if (rule.customerId !== customerId) continue;
    if ((rule.propertyId ?? null) !== (propertyId ?? null)) continue;
    const starts = seriesOccurrenceStarts({
      rruleDefinition: rule.rruleDefinition,
      anchorStartsAt: rule.anchorStartsAt,
      timeZone,
      from,
      until,
    });
    for (const start of starts) {
      keys.add(
        `${customerId}|${propertyId ?? ''}|${calendarDateKeyInTimeZone(timeZone, new Date(start))}`,
      );
    }
  }
  return keys;
}

function seriesCollapseKey(draft: ScheduleImportDraft): string {
  return [
    draft.externalRef ?? '',
    (draft.customerExternalRef ?? '').toLowerCase(),
    (draft.email ?? '').toLowerCase(),
    (draft.fullName ?? `${draft.firstName ?? ''} ${draft.lastName ?? ''}`).trim().toLowerCase(),
    (draft.street ?? '').toLowerCase(),
    (draft.postalCode ?? '').replace(/\D/g, '').slice(0, 5),
    (draft.frequencyRaw ?? '').toLowerCase(),
  ].join('|');
}

function seriesStartIso(draft: ScheduleImportDraft, timeZone: string): string | null {
  const dateSource = draft.scheduleStartRaw ?? draft.dateRaw;
  if (!dateSource) return null;
  const split = splitDateAndTime(dateSource);
  const start = localDateTimeToIso(
    split.date ?? dateSource,
    draft.startTimeRaw || split.time,
    timeZone,
  );
  return start?.iso ?? null;
}

function isSeriesDefinition(draft: ScheduleImportDraft): boolean {
  return draft.source === 'jobber_recurring' || Boolean(draft.scheduleStartRaw);
}

/** Keep cancelled and completed rows visible. Appointment groups start from the earliest upcoming usable row. */
export function collapseSeriesDrafts(
  drafts: ScheduleImportDraft[],
  timeZone: string,
  now: Date,
): {
  series: ScheduleImportDraft[];
  visits: ScheduleImportDraft[];
  skipped: ScheduleImportDisposition[];
} {
  const visits = drafts.filter((draft) => draft.kind === 'visit');
  const skipped: ScheduleImportDisposition[] = [];
  const groups = new Map<string, ScheduleImportDraft[]>();

  for (const draft of drafts) {
    if (draft.kind !== 'series') continue;
    if (
      isCancelledStatus(draft.statusRaw) ||
      isCompletedStatus(draft.statusRaw, draft.completedRaw)
    ) {
      skipped.push(
        skip(
          draft,
          isCancelledStatus(draft.statusRaw) ? 'cancelled' : 'completed',
          isCancelledStatus(draft.statusRaw)
            ? 'Cancelled rows are skipped.'
            : 'Completed rows are skipped.',
        ),
      );
      continue;
    }
    const key = seriesCollapseKey(draft);
    const list = groups.get(key) ?? [];
    list.push(draft);
    groups.set(key, list);
  }

  const series: ScheduleImportDraft[] = [];
  for (const group of groups.values()) {
    const definition = group.find((draft) => isSeriesDefinition(draft)) ?? null;
    if (definition) {
      const cleanerNames = [
        ...new Set(
          group
            .map((draft) => draft.assignedTo?.trim().toLowerCase())
            .filter((value): value is string => Boolean(value)),
        ),
      ];
      const cleanerConflict = cleanerNames.length > 1;
      series.push({
        ...definition,
        cleanerConflict,
        warnings: [
          ...definition.warnings,
          ...(cleanerConflict
            ? ['Collapsed rows named different cleaners. Confirm the assignment after import.']
            : []),
        ],
      });
      for (const draft of group) {
        if (draft.sourceRow === definition.sourceRow) continue;
        skipped.push(
          skip(draft, 'duplicate', 'Collapsed into the series from the recurring job definition.'),
        );
      }
      continue;
    }

    const ranked = group
      .map((draft) => ({ draft, startsAt: seriesStartIso(draft, timeZone) }))
      .filter((row): row is { draft: ScheduleImportDraft; startsAt: string } =>
        Boolean(row.startsAt),
      )
      .sort((left, right) => Date.parse(left.startsAt) - Date.parse(right.startsAt));
    const upcoming = ranked.filter((row) => Date.parse(row.startsAt) >= now.getTime());
    const chosen = upcoming[0] ?? null;
    if (!chosen) {
      for (const draft of group) {
        const startsAt = seriesStartIso(draft, timeZone);
        if (!startsAt) {
          skipped.push(
            skip(
              draft,
              draft.dateRaw ? 'invalid' : 'missing_date',
              draft.dateRaw ? 'Could not read the date or start time.' : 'The row has no date.',
            ),
          );
          continue;
        }
        skipped.push(skip(draft, 'past', 'Past series rows are skipped.'));
      }
      continue;
    }
    const cleanerNames = [
      ...new Set(
        group
          .map((draft) => draft.assignedTo?.trim().toLowerCase())
          .filter((value): value is string => Boolean(value)),
      ),
    ];
    const cleanerConflict = cleanerNames.length > 1;
    series.push({
      ...chosen.draft,
      cleanerConflict,
      warnings: [
        ...chosen.draft.warnings,
        ...(group.length > 1
          ? ['Later or earlier appointments for this series were collapsed.']
          : []),
        ...(cleanerConflict
          ? ['Collapsed rows named different cleaners. Confirm the assignment after import.']
          : []),
      ],
    });
    for (const draft of group) {
      if (draft.sourceRow === chosen.draft.sourceRow) continue;
      const startsAt = seriesStartIso(draft, timeZone);
      if (!startsAt) {
        skipped.push(
          skip(
            draft,
            draft.dateRaw ? 'invalid' : 'missing_date',
            draft.dateRaw ? 'Could not read the date or start time.' : 'The row has no date.',
          ),
        );
        continue;
      }
      if (Date.parse(startsAt) < now.getTime()) {
        skipped.push(skip(draft, 'past', 'Past series rows are skipped.'));
        continue;
      }
      skipped.push(
        skip(
          draft,
          'duplicate',
          'Collapsed into the series from the earliest upcoming appointment.',
        ),
      );
    }
  }

  return { series, visits, skipped };
}

export function disposeScheduleImportDrafts(params: {
  drafts: ScheduleImportDraft[];
  customers: ExistingScheduleCustomer[];
  visits: ExistingScheduleVisit[];
  series: ExistingScheduleSeries[];
  timeZone: string;
  jobTypeMinutes: Map<string, number>;
  now?: Date;
}): ScheduleImportDisposition[] {
  const now = params.now ?? new Date();
  const dispositions: ScheduleImportDisposition[] = [];
  const pendingSeries: ExistingScheduleSeries[] = [...params.series];
  const pendingVisits: ExistingScheduleVisit[] = [...params.visits];
  const customerIndex = indexCustomers(params.customers);
  const visitSlots = new Map<string, ExistingScheduleVisit>();
  const visitRefs = new Map<string, ExistingScheduleVisit>();
  const coveredByCustomer = new Map<string, Set<string>>();
  let coveredSeriesCount = -1;

  const rememberVisit = (visit: ExistingScheduleVisit) => {
    if (visit.status === 'cancelled') return;
    const instant = Date.parse(visit.startsAt);
    if (!Number.isFinite(instant)) return;
    visitSlots.set(`${visit.customerId}|${visit.propertyId ?? ''}|${instant}`, visit);
    if (visit.externalRef) visitRefs.set(`${visit.externalRef}|${instant}`, visit);
  };
  for (const visit of pendingVisits) rememberVisit(visit);

  const collapsed = collapseSeriesDrafts(params.drafts, params.timeZone, now);
  const seriesDrafts = collapsed.series;
  const visitDrafts = collapsed.visits;
  dispositions.push(...collapsed.skipped);

  for (const draft of [...seriesDrafts, ...visitDrafts]) {
    if (isCancelledStatus(draft.statusRaw)) {
      dispositions.push(skip(draft, 'cancelled', 'Cancelled rows are skipped.'));
      continue;
    }
    if (isCompletedStatus(draft.statusRaw, draft.completedRaw)) {
      dispositions.push(skip(draft, 'completed', 'Completed rows are skipped.'));
      continue;
    }

    const dateSource =
      draft.kind === 'series' ? (draft.scheduleStartRaw ?? draft.dateRaw) : draft.dateRaw;
    if (!dateSource) {
      dispositions.push(skip(draft, 'missing_date', 'The row has no date.'));
      continue;
    }
    const split = splitDateAndTime(dateSource);
    const timeRaw = draft.startTimeRaw || split.time;
    const start = localDateTimeToIso(split.date ?? dateSource, timeRaw, params.timeZone);
    if (!start) {
      dispositions.push(skip(draft, 'invalid', 'Could not read the date or start time.'));
      continue;
    }
    const flaggedDraft = { ...draft, defaultedStartTime: start.defaultedStartTime };
    if (start.defaultedStartTime) {
      flaggedDraft.warnings = [...draft.warnings, 'No start time; using 9:00 AM workspace time.'];
    }

    if (draft.kind === 'visit' && new Date(start.iso).getTime() < now.getTime()) {
      dispositions.push(skip(flaggedDraft, 'past', 'Past visits are skipped.'));
      continue;
    }

    const matched = matchCustomer(flaggedDraft, customerIndex);
    if (matched.ambiguous) {
      dispositions.push(
        skip(
          flaggedDraft,
          'ambiguous_customer',
          `More than one customer matches ${customerDisplay(draft)}.`,
        ),
      );
      continue;
    }
    const customer = matched.customer;
    if (!customer) {
      dispositions.push(
        skip(
          flaggedDraft,
          'unmatched_customer',
          `No matching customer for ${customerDisplay(draft)}.`,
        ),
      );
      continue;
    }
    const property = matchProperty(customer, flaggedDraft);
    if (!property.propertyId) {
      dispositions.push(
        skip(
          flaggedDraft,
          property.reason ?? 'unmatched_property',
          property.detail ?? 'No matching service address.',
          customer.customerId,
        ),
      );
      continue;
    }

    const durationFromFile = parseDurationMinutes(flaggedDraft.durationRaw);
    const jobTypeMinutes = flaggedDraft.jobType
      ? (params.jobTypeMinutes.get(flaggedDraft.jobType.toLowerCase()) ?? null)
      : null;
    let durationMinutes = durationFromFile ?? defaultDurationMinutes(jobTypeMinutes);
    let endsAt = addMinutesIso(start.iso, durationMinutes);
    if (flaggedDraft.endTimeRaw) {
      const endSplit = splitDateAndTime(flaggedDraft.endTimeRaw);
      const endDate =
        endSplit.date && /\d/.test(endSplit.date) ? endSplit.date : (split.date ?? dateSource);
      const end = localDateTimeToIso(
        endDate,
        endSplit.time ?? flaggedDraft.endTimeRaw,
        params.timeZone,
      );
      if (end && new Date(end.iso).getTime() > new Date(start.iso).getTime()) {
        endsAt = end.iso;
        durationMinutes = Math.max(
          15,
          Math.round((new Date(endsAt).getTime() - new Date(start.iso).getTime()) / 60_000),
        );
      }
    }

    if (flaggedDraft.kind === 'series') {
      if (!flaggedDraft.frequencyRaw) {
        dispositions.push(skip(flaggedDraft, 'unrecognized_frequency', 'Frequency is missing.'));
        continue;
      }
      let untilIso: string | null = null;
      if (flaggedDraft.scheduleEndRaw) {
        const endSplit = splitDateAndTime(flaggedDraft.scheduleEndRaw);
        const end = localDateTimeToIso(
          endSplit.date ?? flaggedDraft.scheduleEndRaw,
          '23:59',
          params.timeZone,
        );
        untilIso = end?.iso ?? null;
        if (untilIso && new Date(untilIso).getTime() < now.getTime()) {
          dispositions.push(skip(flaggedDraft, 'past', 'The series end date is in the past.'));
          continue;
        }
      }
      const parsed = rruleFromFrequency(
        flaggedDraft.frequencyRaw,
        start.iso,
        params.timeZone,
        untilIso,
      );
      if (!parsed.ok) {
        dispositions.push(skip(flaggedDraft, 'unrecognized_frequency', parsed.reason));
        continue;
      }
      const duplicate = pendingSeries.find(
        (rule) =>
          rule.isActive &&
          rule.customerId === customer.customerId &&
          (rule.propertyId ?? null) === property.propertyId &&
          rule.rruleDefinition === parsed.rrule,
      );
      const duplicateRef =
        flaggedDraft.externalRef &&
        pendingSeries.find(
          (rule) => rule.externalRef && rule.externalRef === flaggedDraft.externalRef,
        );
      if (duplicate || duplicateRef) {
        dispositions.push(
          skip(
            flaggedDraft,
            'duplicate',
            'This series is already on the schedule.',
            customer.customerId,
          ),
        );
        continue;
      }
      pendingSeries.push({
        ruleId: `pending-${flaggedDraft.sourceRow}`,
        customerId: customer.customerId,
        propertyId: property.propertyId,
        rruleDefinition: parsed.rrule,
        anchorStartsAt: start.iso,
        externalRef: flaggedDraft.externalRef,
        importedAt: now.toISOString(),
        isActive: true,
      });
      dispositions.push({
        draft: flaggedDraft,
        action: 'create',
        skipReason: null,
        skipDetail: null,
        matchedCustomerId: customer.customerId,
        matchedPropertyId: property.propertyId,
        startsAt: start.iso,
        endsAt,
        durationMinutes,
        amountCents: parseMoneyCents(flaggedDraft.amountRaw),
        rruleDefinition: parsed.rrule,
        notes: visitNotes(flaggedDraft),
      });
      continue;
    }

    const dateKey = calendarDateKeyInTimeZone(params.timeZone, new Date(start.iso));
    if (coveredSeriesCount !== pendingSeries.length) {
      coveredByCustomer.clear();
      const horizonUntil = new Date(now.getTime() + 120 * 86_400_000);
      for (const rule of pendingSeries) {
        if (!rule.isActive || !rule.importedAt) continue;
        const cacheKey = `${rule.customerId}|${rule.propertyId ?? ''}`;
        if (coveredByCustomer.has(cacheKey)) continue;
        coveredByCustomer.set(
          cacheKey,
          seriesDateKeys(
            pendingSeries,
            rule.customerId,
            rule.propertyId,
            params.timeZone,
            now,
            horizonUntil,
          ),
        );
      }
      coveredSeriesCount = pendingSeries.length;
    }
    const covered =
      coveredByCustomer.get(`${customer.customerId}|${property.propertyId ?? ''}`) ?? new Set();
    if (covered.has(`${customer.customerId}|${property.propertyId ?? ''}|${dateKey}`)) {
      dispositions.push(
        skip(
          flaggedDraft,
          'series_covers_date',
          'An imported series already covers this date.',
          customer.customerId,
        ),
      );
      continue;
    }

    const startMs = Date.parse(start.iso);
    const duplicateVisit = visitSlots.get(
      `${customer.customerId}|${property.propertyId ?? ''}|${startMs}`,
    );
    const duplicateRef =
      flaggedDraft.externalRef && visitRefs.get(`${flaggedDraft.externalRef}|${startMs}`);
    if (duplicateVisit || duplicateRef) {
      dispositions.push(
        skip(
          flaggedDraft,
          'duplicate',
          'This visit is already on the schedule.',
          customer.customerId,
        ),
      );
      continue;
    }

    const createdVisit = {
      visitId: `pending-${flaggedDraft.sourceRow}`,
      customerId: customer.customerId,
      propertyId: property.propertyId,
      startsAt: start.iso,
      externalRef: flaggedDraft.externalRef,
      recurringRuleId: null,
      status: 'scheduled',
    };
    pendingVisits.push(createdVisit);
    rememberVisit(createdVisit);
    dispositions.push({
      draft: flaggedDraft,
      action: 'create',
      skipReason: null,
      skipDetail: null,
      matchedCustomerId: customer.customerId,
      matchedPropertyId: property.propertyId,
      startsAt: start.iso,
      endsAt,
      durationMinutes,
      amountCents: parseMoneyCents(flaggedDraft.amountRaw),
      rruleDefinition: null,
      notes: visitNotes(flaggedDraft),
    });
  }

  return dispositions;
}

export function skipReasonLabel(reason: ScheduleImportSkipReason | null): string {
  if (reason === 'unmatched_customer') return 'Unmatched customer';
  if (reason === 'ambiguous_customer') return 'Ambiguous customer';
  if (reason === 'unmatched_property') return 'Unmatched address';
  if (reason === 'ambiguous_property') return 'Ambiguous address';
  if (reason === 'duplicate') return 'Already here';
  if (reason === 'past') return 'Past';
  if (reason === 'completed') return 'Completed';
  if (reason === 'cancelled') return 'Cancelled';
  if (reason === 'invalid') return 'Invalid row';
  if (reason === 'unrecognized_frequency') return 'Unrecognized frequency';
  if (reason === 'missing_date') return 'Missing date';
  if (reason === 'series_covers_date') return 'Covered by series';
  return 'Skip';
}
