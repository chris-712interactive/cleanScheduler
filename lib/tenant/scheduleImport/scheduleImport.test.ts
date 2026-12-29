import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { canImportTenantSchedule } from '@/lib/tenant/scheduleImport/access';
import { buildScheduleImportErrorCsv } from '@/lib/tenant/scheduleImport/errorCsv';
import { disposeScheduleImportDrafts } from '@/lib/tenant/scheduleImport/matchExisting';
import { parseScheduleImportCsv } from '@/lib/tenant/scheduleImport/parseScheduleImportCsv';
import { rruleFromFrequency } from '@/lib/tenant/scheduleImport/parseValues';
import { describeRecurringRrule } from '@/lib/schedule/describeRecurringRrule';
import type {
  ExistingScheduleCustomer,
  ExistingScheduleSeries,
  ExistingScheduleVisit,
} from '@/lib/tenant/scheduleImport/types';

const fixture = (name: string) =>
  readFileSync(join(process.cwd(), 'lib/tenant/scheduleImport/fixtures', name), 'utf8');

const riley: ExistingScheduleCustomer = {
  customerId: 'cust-riley',
  externalRef: 'jobber:11',
  email: 'customer.residential@example.test',
  phone: '+18285550101',
  firstName: 'Riley',
  lastName: 'Example',
  properties: [
    {
      propertyId: 'prop-home',
      addressLine1: '1 Home Street',
      postalCode: '28801',
      isPrimary: true,
    },
  ],
};

const casey: ExistingScheduleCustomer = {
  customerId: 'cust-casey',
  externalRef: null,
  email: 'casey.residential@example.test',
  phone: null,
  firstName: 'Casey',
  lastName: 'Example',
  properties: [
    {
      propertyId: 'prop-casey',
      addressLine1: '8 Market Street',
      postalCode: '28801',
      isPrimary: true,
    },
  ],
};

const now = new Date('2027-01-01T12:00:00.000Z');

function plan(
  csv: string,
  extras?: { visits?: ExistingScheduleVisit[]; series?: ExistingScheduleSeries[] },
) {
  const parsed = parseScheduleImportCsv(csv);
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) throw new Error(parsed.error);
  return disposeScheduleImportDrafts({
    drafts: parsed.parsed.drafts,
    customers: [riley, casey],
    visits: extras?.visits ?? [],
    series: extras?.series ?? [],
    timeZone: 'America/New_York',
    jobTypeMinutes: new Map([['standard clean', 120]]),
    now,
  });
}

describe('schedule CSV import presets', () => {
  it('detects a Jobber Visits report and creates upcoming one-off visits', () => {
    const parsed = parseScheduleImportCsv(fixture('jobber-visits.sample.csv'));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.parsed.source).toBe('jobber_visits');
    const rows = plan(fixture('jobber-visits.sample.csv'));
    expect(rows.find((row) => row.draft.externalRef === '1001')?.action).toBe('create');
    expect(rows.find((row) => row.draft.externalRef === '1002')?.skipReason).toBe('completed');
    expect(rows.find((row) => row.draft.externalRef === '1003')?.skipReason).toBe(
      'unmatched_customer',
    );
  });

  it('detects a Jobber Recurring jobs report and skips unrecognized frequency', () => {
    const parsed = parseScheduleImportCsv(fixture('jobber-recurring.sample.csv'));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.parsed.source).toBe('jobber_recurring');
    const rows = plan(fixture('jobber-recurring.sample.csv'));
    const weekly = rows.find((row) => row.draft.externalRef === '2001');
    expect(weekly?.action).toBe('create');
    expect(weekly?.draft.kind).toBe('series');
    expect(weekly?.draft.defaultedStartTime).toBe(true);
    expect(weekly?.rruleDefinition).toMatch(/^FREQ=WEEKLY;BYDAY=MO;INTERVAL=1;UNTIL=/);
    expect(rows.find((row) => row.draft.externalRef === '2002')?.skipReason).toBe(
      'unrecognized_frequency',
    );
    expect(rows.find((row) => row.draft.externalRef === '2003')?.skipReason).toBe(
      'unrecognized_frequency',
    );
  });

  it('detects a Housecall Pro jobs export and skips completed, cancelled, and past rows', () => {
    const parsed = parseScheduleImportCsv(fixture('housecall-jobs.sample.csv'));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.parsed.source).toBe('housecall_jobs');
    const rows = plan(fixture('housecall-jobs.sample.csv'));
    expect(rows.find((row) => row.draft.externalRef === 'hcp-501')?.action).toBe('create');
    expect(rows.find((row) => row.draft.externalRef === 'hcp-502')?.skipReason).toBe('completed');
    expect(rows.find((row) => row.draft.externalRef === 'hcp-503')?.skipReason).toBe('cancelled');
  });

  it('creates a series from a generic row that has a frequency and appointment date', () => {
    const parsed = parseScheduleImportCsv(fixture('generic-zenmaid.sample.csv'));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.parsed.source).toBe('generic');
    const rows = plan(fixture('generic-zenmaid.sample.csv'));
    expect(rows[0]?.action).toBe('create');
    expect(rows[0]?.draft.kind).toBe('series');
    expect(rows[0]?.rruleDefinition).toBe('FREQ=WEEKLY;BYDAY=MO;INTERVAL=1');
  });

  it('collapses many generic appointment rows for the same recurring job into one series', () => {
    const csv = [
      'Customer Full Name,Service Frequency,Appointment Date,Street,Zip',
      'Riley Example,Weekly,01/25/2027 11:00 AM,1 Home Street,28801',
      'Riley Example,Weekly,02/01/2027 11:00 AM,1 Home Street,28801',
      'Riley Example,Weekly,02/08/2027 11:00 AM,1 Home Street,28801',
    ].join('\n');
    const parsed = parseScheduleImportCsv(csv);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.parsed.drafts).toHaveLength(3);
    const rows = plan(csv);
    expect(rows.filter((row) => row.action === 'create')).toHaveLength(1);
    expect(rows.find((row) => row.action === 'create')?.draft.kind).toBe('series');
  });

  it('starts a collapsed series from the earliest upcoming usable row', () => {
    const csv = [
      'Customer Full Name,Service Frequency,Appointment Date,Street,Zip,Job Status',
      'Riley Example,Weekly,02/08/2027 11:00 AM,1 Home Street,28801,Scheduled',
      'Riley Example,Weekly,12/15/2026 11:00 AM,1 Home Street,28801,Scheduled',
      'Riley Example,Weekly,01/25/2027 11:00 AM,1 Home Street,28801,Cancelled',
      'Riley Example,Weekly,01/18/2027 11:00 AM,1 Home Street,28801,Scheduled',
    ].join('\n');
    const rows = plan(csv);
    const created = rows.find((row) => row.action === 'create');
    expect(created?.draft.kind).toBe('series');
    expect(created?.startsAt).toBe('2027-01-18T16:00:00.000Z');
    expect(rows.some((row) => row.skipReason === 'cancelled')).toBe(true);
    expect(rows.some((row) => row.skipReason === 'past')).toBe(true);
  });

  it('imports a Jobber recurring job that started in the past when it has no end date', () => {
    const csv = [
      'Job #,Client name,Service Street,Service Zip,Visit frequency,Schedule start date,Schedule end date',
      '3001,Casey Example,8 Market Street,28801,Weekly,01/18/2026,',
    ].join('\n');
    const rows = plan(csv);
    expect(rows[0]?.action).toBe('create');
    expect(rows[0]?.draft.kind).toBe('series');
    expect(rows[0]?.startsAt).toBe('2026-01-18T14:00:00.000Z');
    expect(rows[0]?.rruleDefinition).toBe('FREQ=WEEKLY;BYDAY=SU;INTERVAL=1');
  });

  it('skips a series definition whose end date has passed', () => {
    const csv = [
      'Job #,Client name,Service Street,Service Zip,Visit frequency,Schedule start date,Schedule end date',
      '3002,Casey Example,8 Market Street,28801,Weekly,01/18/2026,06/18/2026',
    ].join('\n');
    const rows = plan(csv);
    expect(rows[0]?.skipReason).toBe('past');
  });

  it('starts a mixed past and upcoming appointment group from the earliest upcoming row', () => {
    const csv = [
      'Customer Full Name,Service Frequency,Appointment Date,Street,Zip',
      'Riley Example,Weekly,12/15/2026 11:00 AM,1 Home Street,28801',
      'Riley Example,Weekly,01/18/2027 11:00 AM,1 Home Street,28801',
      'Riley Example,Weekly,02/08/2027 11:00 AM,1 Home Street,28801',
    ].join('\n');
    const rows = plan(csv);
    const created = rows.find((row) => row.action === 'create');
    expect(created?.draft.kind).toBe('series');
    expect(created?.startsAt).toBe('2027-01-18T16:00:00.000Z');
    expect(rows.filter((row) => row.skipReason === 'past')).toHaveLength(1);
  });
});

describe('schedule CSV import matching and dedupe', () => {
  it('matches by email, then phone and last name, then name and street', () => {
    const byEmail = plan(
      'Client name,Client email,Date,Service Street,Service Zip\nSomeone Else,customer.residential@example.test,01/15/2027 10:00 AM,1 Home Street,28801\n',
    );
    expect(byEmail[0]?.matchedCustomerId).toBe('cust-riley');

    const byPhone = plan(
      'First Name,Last Name,Client phone,Date,Service Street,Service Zip\nRiley,Example,8285550101,01/15/2027 10:00 AM,1 Home Street,28801\n',
    );
    expect(byPhone[0]?.matchedCustomerId).toBe('cust-riley');

    const byName = plan(
      'Client name,Date,Service Street,Service Zip\nRiley Example,01/15/2027 10:00 AM,1 Home Street,28801\n',
    );
    expect(byName[0]?.matchedCustomerId).toBe('cust-riley');
  });

  it('skips a re-upload of the same visit and a one-off on a date covered by an imported series', () => {
    const first = plan(fixture('jobber-visits.sample.csv'));
    const created = first.find((row) => row.action === 'create');
    expect(created?.startsAt).toBeTruthy();
    const again = plan(fixture('jobber-visits.sample.csv'), {
      visits: [
        {
          visitId: 'visit-1',
          customerId: 'cust-riley',
          propertyId: 'prop-home',
          startsAt: created!.startsAt!.replace('.000Z', '+00:00'),
          externalRef: '1001',
          recurringRuleId: null,
          status: 'scheduled',
        },
      ],
    });
    expect(again.find((row) => row.draft.externalRef === '1001')?.skipReason).toBe('duplicate');

    const cancelledAgain = plan(fixture('jobber-visits.sample.csv'), {
      visits: [
        {
          visitId: 'visit-cancelled',
          customerId: 'cust-riley',
          propertyId: 'prop-home',
          startsAt: created!.startsAt!,
          externalRef: '1001',
          recurringRuleId: null,
          status: 'cancelled',
        },
      ],
    });
    expect(cancelledAgain.find((row) => row.draft.externalRef === '1001')?.action).toBe('create');

    const covered = plan(
      'Client name,Client email,Date,Service Street,Service Zip\nRiley Example,customer.residential@example.test,01/18/2027 10:00 AM,1 Home Street,28801\n',
      {
        series: [
          {
            ruleId: 'rule-1',
            customerId: 'cust-riley',
            propertyId: 'prop-home',
            rruleDefinition: 'FREQ=WEEKLY;BYDAY=MO;INTERVAL=1',
            anchorStartsAt: '2027-01-18T15:00:00.000Z',
            externalRef: '2001',
            importedAt: '2027-01-01T00:00:00.000Z',
            isActive: true,
          },
        ],
      },
    );
    expect(covered[0]?.skipReason).toBe('series_covers_date');
  });

  it('skips an ambiguous customer match and requires ZIP when both sides have one', () => {
    const twin: ExistingScheduleCustomer = {
      ...riley,
      customerId: 'cust-riley-2',
      email: 'other.residential@example.test',
    };
    const parsed = parseScheduleImportCsv(
      'Client name,Date,Service Street,Service Zip\nRiley Example,01/15/2027 10:00 AM,1 Home Street,28801\n',
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const ambiguous = disposeScheduleImportDrafts({
      drafts: parsed.parsed.drafts,
      customers: [riley, twin],
      visits: [],
      series: [],
      timeZone: 'America/New_York',
      jobTypeMinutes: new Map(),
      now,
    });
    expect(ambiguous[0]?.skipReason).toBe('ambiguous_customer');

    const zipMiss = plan(
      'Client name,Client email,Date,Service Street,Service Zip\nRiley Example,customer.residential@example.test,01/15/2027 10:00 AM,1 Home Street,99999\n',
    );
    expect(zipMiss[0]?.skipReason).toBe('unmatched_property');
  });

  it('plans a 1,001-row visit file and treats a re-upload as duplicates', () => {
    const lines = [
      'Client name,Client email,Date,Visit title,Service Street,Service Zip,Scheduled duration',
    ];
    for (let index = 0; index < 1001; index += 1) {
      const start = Date.UTC(2027, 5, 15, 10, 0, 0) + index * 3_600_000;
      const date = new Date(start);
      const month = String(date.getUTCMonth() + 1).padStart(2, '0');
      const day = String(date.getUTCDate()).padStart(2, '0');
      const hour24 = date.getUTCHours();
      const hour = hour24 % 12 || 12;
      const ampm = hour24 >= 12 ? 'PM' : 'AM';
      const stamp = `${month}/${day}/2027 ${hour}:00 ${ampm}`;
      lines.push(
        `Riley Example,customer.residential@example.test,${stamp},Visit ${index},1 Home Street,28801,2 hours`,
      );
    }
    const csv = lines.join('\n');
    const first = plan(csv);
    expect(first.filter((row) => row.action === 'create')).toHaveLength(1001);
    const again = plan(csv, {
      visits: first
        .filter((row) => row.action === 'create')
        .map((row, index) => ({
          visitId: `visit-${index}`,
          customerId: 'cust-riley',
          propertyId: 'prop-home',
          startsAt: row.startsAt!.replace('.000Z', '+00:00'),
          externalRef: null,
          recurringRuleId: null,
          status: 'scheduled',
        })),
    });
    expect(again.every((row) => row.skipReason === 'duplicate')).toBe(true);
  });

  it('uses the only property when the row has no street', () => {
    const rows = plan(
      'Client name,Client email,Date\nCasey Example,casey.residential@example.test,01/19/2027 9:00 AM\n',
    );
    expect(rows[0]?.matchedPropertyId).toBe('prop-casey');
  });
});

describe('schedule CSV import permissions, isolation, and side effects', () => {
  it('requires owner or admin with both schedule.manage and customers.manage', () => {
    expect(canImportTenantSchedule('admin', new Set(['schedule.manage', 'customers.manage']))).toBe(
      true,
    );
    expect(canImportTenantSchedule('owner', new Set(['schedule.manage', 'customers.manage']))).toBe(
      true,
    );
    expect(canImportTenantSchedule('admin', new Set(['schedule.manage']))).toBe(false);
    expect(
      canImportTenantSchedule('employee', new Set(['schedule.manage', 'customers.manage'])),
    ).toBe(false);
  });

  it('does not call visit emails, series emails, or visit.scheduled webhooks', () => {
    const source = readFileSync(join(process.cwd(), 'lib/tenant/scheduleImport/commit.ts'), 'utf8');
    const actions = readFileSync(
      join(process.cwd(), 'app/tenant/schedule/importActions.ts'),
      'utf8',
    );
    for (const text of [source, actions]) {
      expect(text).not.toContain('notifyCustomerOfficeVisitCreated');
      expect(text).not.toContain('notifyCustomerRecurringSeries');
      expect(text).not.toContain('emitVisitWebhookEvent');
      expect(text).not.toContain('queueCleanerScheduleNotice');
    }
  });

  it('loads existing customers only for the membership tenant id', () => {
    const source = readFileSync(
      join(process.cwd(), 'lib/tenant/scheduleImport/loadExisting.ts'),
      'utf8',
    );
    expect(source).toContain(".eq('tenant_id', tenantId)");
    expect(source).toContain(".order('id', { ascending: true })");
    expect(source).toContain(".gt('id', afterId)");
    expect(source).toContain(".gte('starts_at', sinceIso)");
    expect(source).toContain(".neq('status', 'cancelled')");
    const actions = readFileSync(
      join(process.cwd(), 'app/tenant/schedule/importActions.ts'),
      'utf8',
    );
    expect(actions).toContain('membership.tenantId');
    expect(actions).not.toContain('user_metadata');
  });

  it('prefixes formula cells in the error CSV', () => {
    const csv = buildScheduleImportErrorCsv([
      { sourceRow: 2, customer: '=CMD', title: '+Visit', reason: '@skip' },
    ]);
    expect(csv).toContain("'=CMD");
    expect(csv).toContain("'+Visit");
    expect(csv).toContain("'@skip");
  });
});

describe('imported series cadence display', () => {
  it('labels a Saturday weekly series without rewriting it to a weekday preset', () => {
    expect(describeRecurringRrule('FREQ=WEEKLY;BYDAY=SA;INTERVAL=1')).toBe('Weekly · Saturday');
    const parsed = rruleFromFrequency(
      'Weekly',
      '2027-01-16T14:00:00.000Z',
      'America/New_York',
      null,
    );
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.rrule).toBe('FREQ=WEEKLY;BYDAY=SA;INTERVAL=1');
  });
});

describe('commitScheduleImport', () => {
  it('batches inserts, scopes materialize to the tenant, and guards the confirm button', () => {
    const source = readFileSync(join(process.cwd(), 'lib/tenant/scheduleImport/commit.ts'), 'utf8');
    expect(source).toContain('INSERT_CHUNK');
    expect(source).toContain('materializeRecurringVisitsForRuleIds(');
    expect(source).toContain('params.tenantId');
    expect(source).toContain('createdRuleIds');
    expect(source).toContain('materialized.errors');
    const actions = readFileSync(
      join(process.cwd(), 'app/tenant/schedule/importActions.ts'),
      'utf8',
    );
    expect(actions).toContain('warning: written.failed > 0 ? undefined : written.error');
    const wizard = readFileSync(
      join(process.cwd(), 'app/tenant/schedule/import/ScheduleImportWizard.tsx'),
      'utf8',
    );
    expect(wizard).toContain('commitLock.current');
    expect(wizard).toContain('disabled={pending != null}');
    expect(wizard).toContain('preview.counts.visits + preview.counts.series > 0');
    expect(wizard).toContain('visits generated for those series');
    expect(actions).toContain('if (creates === 0)');
  });
});

describe('schedule import encryption and materializer guards', () => {
  it('encrypts series import_notes and copies them onto generated visits', () => {
    const fields = readFileSync(
      join(process.cwd(), 'lib/security/columnEncryptionFields.ts'),
      'utf8',
    );
    expect(fields).toMatch(
      /recurring_appointment_rules: \[\s*\{ column: 'import_notes', kind: 'note' \},\s*\{ column: 'imported_cleaner_value', kind: 'note' \},\s*\]/,
    );
    const materializer = readFileSync(
      join(process.cwd(), 'lib/schedule/recurringVisitMaterialize.ts'),
      'utf8',
    );
    expect(materializer).toContain('importedNotes(raw)');
    expect(materializer).toContain(".is('recurring_rule_id', null)");
    expect(materializer).toContain(".not('imported_at', 'is', null)");
    expect(materializer).toContain('occupiedError');
    expect(materializer).toContain(".eq('tenant_id', scope.tenantId)");
  });
});
