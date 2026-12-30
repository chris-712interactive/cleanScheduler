import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { canImportTenantServices } from '@/lib/tenant/serviceImport/access';
import { buildServiceImportErrorCsv } from '@/lib/tenant/serviceImport/errorCsv';
import { templatesForServiceImportPreview } from '@/lib/tenant/serviceImport/loadExisting';
import { disposeServiceImportDrafts } from '@/lib/tenant/serviceImport/matchExisting';
import { parseServiceImportCsv } from '@/lib/tenant/serviceImport/parseServiceImportCsv';
import { liveServiceImportCounts } from '@/lib/tenant/serviceImport/preview';
import {
  formatJobTypeSettingsPrice,
  quotePrefillFromJobType,
} from '@/lib/tenant/serviceImport/quotePrefill';
import { parseServicePropertyKind } from '@/lib/tenant/serviceImport/parseValues';
import { suggestServiceColumnMap } from '@/lib/tenant/serviceImport/columnMap';
import type {
  ExistingServiceOffer,
  ExistingServiceTemplate,
} from '@/lib/tenant/serviceImport/types';
import type { JobTypeCatalogEntry } from '@/lib/tenant/jobTypeCatalog';

const builtIn: ExistingServiceTemplate = {
  id: 'tpl-standard',
  name: 'Standard cleaning',
  serviceLabel: 'Standard cleaning',
  jobType: 'residential',
  isActive: true,
  isSystemDefault: true,
  amountCents: null,
  importedServiceId: null,
  importedServiceSource: null,
};

function parse(csv: string, segment: 'residential' | 'commercial' | 'both' = 'both') {
  return parseServiceImportCsv(csv, {
    source: 'generic',
    defaultPropertyKind: segment === 'commercial' ? 'commercial' : 'residential',
    serviceSegment: segment,
  });
}

describe('service CSV import', () => {
  it('parses the four pricing types and defaults a blank duration', () => {
    const parsed = parse(
      [
        'Name,Pricing type,Price,Square foot rate,Bedroom rate,Bathroom rate,Duration minutes',
        'Flat clean,flat,150,,,',
        'Hourly clean,hourly,45,,,,90',
        'Sqft clean,per_sqft,,0.12,,,',
        'Bed bath clean,beds_baths,,,25,15,',
      ].join('\n'),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.parsed.drafts.map((row) => row.pricingMethod)).toEqual([
      'flat',
      'hourly',
      'per_sqft',
      'beds_baths',
    ]);
    expect(parsed.parsed.drafts[0]?.durationMinutes).toBe(120);
    expect(parsed.parsed.drafts[0]?.durationDefaulted).toBe(true);
    expect(parsed.parsed.drafts[0]?.amountCents).toBe(15000);
    expect(parsed.parsed.drafts[2]?.perSqftCents).toBe(12);
    expect(parsed.parsed.drafts[3]?.perBedroomCents).toBe(2500);
  });

  it('maps Housecall each to flat and flags unknown units', () => {
    const parsed = parseServiceImportCsv(
      ['Name,Price,unit_of_measure,uuid', 'Kitchen,80,each,svc-1', 'Odd,10,gallon,svc-2'].join(
        '\n',
      ),
      { source: 'housecall', defaultPropertyKind: 'residential', serviceSegment: 'residential' },
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.parsed.drafts[0]?.pricingMethod).toBe('flat');
    expect(parsed.parsed.drafts[1]?.error).toMatch(/gallon/);
  });

  it('skips Jobber material rows and keeps service rows', () => {
    const parsed = parseServiceImportCsv(
      [
        'Name,Description,Category,Unit Price,Unit Cost,Taxable',
        'Deep clean,Top to bottom,Service,220,40,true',
        'Filter,HVAC,Material,12,4,true',
      ].join('\n'),
      { source: 'jobber', defaultPropertyKind: 'residential', serviceSegment: 'residential' },
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.parsed.drafts[0]?.error).toBeNull();
    expect(parsed.parsed.drafts[1]?.error).toMatch(/Material/);
    expect(parsed.parsed.ignoredColumns).toEqual(expect.arrayContaining(['Taxable', 'Unit Cost']));
  });

  it('rejects commercial kinds and square-foot prices on a residential workspace', () => {
    const parsed = parse(
      [
        'Name,Property kind,Pricing type,Price,Square foot rate',
        'Office,commercial,flat,200,',
        'Floors,residential,per_sqft,,0.10',
      ].join('\n'),
      'residential',
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.parsed.drafts[0]?.error).toBeTruthy();
    expect(parsed.parsed.drafts[1]?.error).toMatch(/commercial/);
  });

  it('rejects beds and baths pricing on a commercial workspace', () => {
    const parsed = parse(
      ['Name,Pricing type,Bedroom rate,Bathroom rate', 'Home,beds_baths,20,10'].join('\n'),
      'commercial',
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.parsed.drafts[0]?.error).toMatch(/residential/);
  });

  it('links a built-in name on an empty catalog without writing during preview', () => {
    const parsed = parse(
      ['Name,Price', 'Standard cleaning,140', 'Post construction,300'].join('\n'),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const starter = disposeServiceImportDrafts({
      drafts: parsed.parsed.drafts,
      templates: templatesForServiceImportPreview([]),
      offers: [],
      source: 'generic',
      customTypesEnabled: false,
      customCount: 0,
    });
    expect(starter[0]?.action).toBe('link');
    expect(starter[1]?.action).toBe('offer_only');
    const actions = readFileSync(
      join(process.cwd(), 'app/tenant/settings/services/importActions.ts'),
      'utf8',
    );
    expect(actions).toContain('templatesForServiceImportPreview(templates)');
    expect(actions).not.toContain('ensureTenantJobTypeCatalog');
  });

  it('links a matching built-in and creates custom types only on Pro', () => {
    const parsed = parse(
      [
        'Name,Price,Previous system ID',
        'Standard cleaning,140,S-1',
        'Post construction,300,S-2',
      ].join('\n'),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const starter = disposeServiceImportDrafts({
      drafts: parsed.parsed.drafts,
      templates: [builtIn],
      offers: [],
      source: 'generic',
      customTypesEnabled: false,
      customCount: 0,
    });
    expect(starter[0]?.action).toBe('link');
    expect(starter[1]?.action).toBe('offer_only');

    const pro = disposeServiceImportDrafts({
      drafts: parsed.parsed.drafts,
      templates: [builtIn],
      offers: [],
      source: 'generic',
      customTypesEnabled: true,
      customCount: 0,
    });
    expect(pro[0]?.action).toBe('link');
    expect(pro[1]?.action).toBe('create');
  });

  it('stops creating custom types at the 50-row cap', () => {
    const parsed = parse(['Name,Price', 'One,10', 'Two,20'].join('\n'));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const rows = disposeServiceImportDrafts({
      drafts: parsed.parsed.drafts,
      templates: [],
      offers: [],
      source: 'generic',
      customTypesEnabled: true,
      customCount: 49,
    });
    expect(rows[0]?.action).toBe('create');
    expect(rows[1]?.skipReason).toMatch(/limit reached/);
  });

  it('skips a re-import and flags ambiguous or conflicting matches', () => {
    const parsed = parse(
      [
        'Name,Price,Previous system ID',
        'Standard cleaning,140,S-1',
        'Twin,10,T-1',
        'Twin,12,T-2',
      ].join('\n'),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const imported: ExistingServiceTemplate = {
      ...builtIn,
      importedServiceId: 'S-1',
      importedServiceSource: 'generic',
    };
    const twins: ExistingServiceTemplate[] = [
      { ...builtIn, id: 'a', name: 'Twin', serviceLabel: 'Twin' },
      { ...builtIn, id: 'b', name: 'Twin', serviceLabel: 'Twin' },
    ];
    const again = disposeServiceImportDrafts({
      drafts: [parsed.parsed.drafts[0]!],
      templates: [imported],
      offers: [],
      source: 'generic',
      customTypesEnabled: true,
      customCount: 0,
    });
    expect(again[0]?.action).toBe('skip');

    const conflict = disposeServiceImportDrafts({
      drafts: parsed.parsed.drafts.slice(1),
      templates: twins,
      offers: [] as ExistingServiceOffer[],
      source: 'generic',
      customTypesEnabled: true,
      customCount: 0,
    });
    expect(conflict[0]?.skipReason).toMatch(/conflicts|More than one/);
    expect(conflict[1]?.skipReason).toBeTruthy();
  });

  it('does not map Housecall Industry to property kind and flags unknown kinds', () => {
    expect(suggestServiceColumnMap(['Name', 'Industry', 'Price']).propertyKind).toBeUndefined();
    const parsed = parseServiceImportCsv(
      ['Name,Industry,Price', 'Kitchen,Home Cleaning,80'].join('\n'),
      { source: 'housecall', defaultPropertyKind: 'commercial', serviceSegment: 'commercial' },
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.parsed.drafts[0]?.propertyKind).toBe('commercial');
    expect(parsed.parsed.ignoredColumns).toContain('Industry');
    expect(parseServicePropertyKind('warehouse', 'residential')).toEqual({ ok: false });
    const unknown = parse(['Name,Property kind,Price', 'Odd,warehouse,10'].join('\n'));
    expect(unknown.ok).toBe(true);
    if (!unknown.ok) return;
    expect(unknown.parsed.drafts[0]?.error).toMatch(/not recognized/);
  });

  it('detects conflicting imported ids even when one row is unchecked', () => {
    const parsed = parse(
      ['Name,Price,Previous system ID', 'Kitchen clean,80,S-9', 'Bath clean,90,S-9'].join('\n'),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const drafts = parsed.parsed.drafts.map((draft, index) =>
      index === 1 ? { ...draft, selected: false } : draft,
    );
    const rows = disposeServiceImportDrafts({
      drafts,
      templates: [builtIn],
      offers: [],
      source: 'generic',
      customTypesEnabled: true,
      customCount: 0,
    });
    expect(rows[0]?.skipReason).toMatch(/imported id conflicts/);
  });

  it('skips every row when the same imported id has different names', () => {
    const parsed = parse(
      [
        'Name,Price,Previous system ID',
        'Kitchen clean,80,S-9',
        'Bath clean,90,S-9',
        'Same offer,40,S-8',
        'Same offer,40,S-8',
      ].join('\n'),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const rows = disposeServiceImportDrafts({
      drafts: parsed.parsed.drafts,
      templates: [builtIn],
      offers: [],
      source: 'generic',
      customTypesEnabled: true,
      customCount: 0,
    });
    expect(rows[0]?.action).toBe('skip');
    expect(rows[1]?.action).toBe('skip');
    expect(rows[0]?.skipReason).toMatch(/imported id conflicts/);
    expect(rows[1]?.skipReason).toMatch(/imported id conflicts/);
    expect(rows[2]?.action).toBe('create');
    expect(rows[3]?.skipReason).toMatch(/repeated/);
  });

  it('skips every conflicting duplicate and keeps the first identical row', () => {
    const parsed = parse(['Name,Price', 'Twin,10', 'Twin,12', 'Same,20', 'Same,20'].join('\n'));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const rows = disposeServiceImportDrafts({
      drafts: parsed.parsed.drafts,
      templates: [],
      offers: [],
      source: 'generic',
      customTypesEnabled: true,
      customCount: 0,
    });
    expect(rows[0]?.action).toBe('skip');
    expect(rows[1]?.action).toBe('skip');
    expect(rows[0]?.skipReason).toMatch(/conflicts/);
    expect(rows[1]?.skipReason).toMatch(/conflicts/);
    expect(rows[2]?.action).toBe('create');
    expect(rows[3]?.skipReason).toMatch(/duplicate/);
  });

  it('rejects square-foot and beds-baths prices that do not match the row property kind', () => {
    const parsed = parse(
      [
        'Name,Property kind,Pricing type,Square foot rate,Bedroom rate,Bathroom rate',
        'Home sqft,residential,per_sqft,0.10,,',
        'Office beds,commercial,beds_baths,,20,10',
      ].join('\n'),
      'both',
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.parsed.drafts[0]?.error).toMatch(/commercial/);
    expect(parsed.parsed.drafts[1]?.error).toMatch(/residential/);
  });

  it('warns when a duration under 15 minutes cannot create a booking offer', () => {
    const parsed = parse(['Name,Price,Duration minutes', 'Quick wipe,40,10'].join('\n'));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.parsed.drafts[0]?.warnings.join(' ')).toMatch(/under 15 minutes/);
  });

  it('denies field employees and viewers', () => {
    expect(canImportTenantServices('owner')).toBe(true);
    expect(canImportTenantServices('admin')).toBe(true);
    expect(canImportTenantServices('employee')).toBe(false);
    expect(canImportTenantServices('viewer')).toBe(false);
  });

  it('prefills quote prices for the four pricing types', () => {
    const entry = {
      id: 'tpl',
      estimated_hours: 2,
    } as JobTypeCatalogEntry;
    expect(
      quotePrefillFromJobType({
        entry,
        price: {
          pricingMethod: 'flat',
          amountCents: 15000,
          hourlyRateCents: null,
          sqftRateCents: null,
          bedroomCents: null,
          bathroomCents: null,
        },
        durationHours: 2,
        sqft: null,
        bedrooms: null,
        bathrooms: null,
      }).amount_dollars,
    ).toBe('150.00');
    expect(
      quotePrefillFromJobType({
        entry,
        price: {
          pricingMethod: 'hourly',
          amountCents: 4500,
          hourlyRateCents: 4500,
          sqftRateCents: null,
          bedroomCents: null,
          bathroomCents: null,
        },
        durationHours: 2,
        sqft: null,
        bedrooms: null,
        bathrooms: null,
      }).amount_dollars,
    ).toBe('90.00');
    expect(
      quotePrefillFromJobType({
        entry,
        price: {
          pricingMethod: 'per_sqft',
          amountCents: null,
          hourlyRateCents: null,
          sqftRateCents: 12,
          bedroomCents: null,
          bathroomCents: null,
        },
        durationHours: 2,
        sqft: 1000,
        bedrooms: null,
        bathrooms: null,
      }).amount_dollars,
    ).toBe('120.00');
    expect(
      quotePrefillFromJobType({
        entry,
        price: {
          pricingMethod: 'beds_baths',
          amountCents: null,
          hourlyRateCents: null,
          sqftRateCents: null,
          bedroomCents: 2500,
          bathroomCents: 1500,
        },
        durationHours: 2,
        sqft: null,
        bedrooms: 3,
        bathrooms: 2,
      }).amount_dollars,
    ).toBe('105.00');
    expect(
      quotePrefillFromJobType({
        entry,
        price: {
          pricingMethod: 'beds_baths',
          amountCents: null,
          hourlyRateCents: null,
          sqftRateCents: null,
          bedroomCents: 2500,
          bathroomCents: 1500,
        },
        durationHours: 2,
        sqft: null,
        bedrooms: 3,
        bathrooms: 2.5,
      }).amount_dollars,
    ).toBe('112.50');
    expect(
      formatJobTypeSettingsPrice({
        pricingMethod: 'beds_baths',
        amountCents: null,
        hourlyRateCents: null,
        sqftRateCents: null,
        bedroomCents: 2500,
        bathroomCents: 1500,
      }),
    ).toBe('$25.00/bedroom · $15.00/bathroom');
    expect(
      quotePrefillFromJobType({
        entry,
        price: {
          pricingMethod: 'beds_baths',
          amountCents: null,
          hourlyRateCents: null,
          sqftRateCents: null,
          bedroomCents: 2500,
          bathroomCents: 1500,
        },
        durationHours: 2,
        sqft: null,
        bedrooms: null,
        bathrooms: null,
      }).hint,
    ).toMatch(/bedrooms/);
  });

  it('lists only imported unlinked booking offers on job types', () => {
    const loader = readFileSync(
      join(process.cwd(), 'lib/tenant/serviceImport/loadQuotePrices.ts'),
      'utf8',
    );
    expect(loader).toContain(".not('imported_at', 'is', null)");
  });

  it('updates new job type counts as soon as a row is unchecked', () => {
    const parsed = parse(['Name,Price', 'Post construction,300', 'Window wash,80'].join('\n'));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const rows = disposeServiceImportDrafts({
      drafts: parsed.parsed.drafts,
      templates: [builtIn],
      offers: [],
      source: 'generic',
      customTypesEnabled: true,
      customCount: 0,
    });
    expect(liveServiceImportCounts(rows, {}).create).toBe(2);
    expect(liveServiceImportCounts(rows, { '2': { selected: false } }).create).toBe(1);
    expect(liveServiceImportCounts(rows, { '2': { selected: false } }).skip).toBe(1);
  });

  it('counts every preview skip on confirm, not only unchecked rows', () => {
    const commit = readFileSync(join(process.cwd(), 'lib/tenant/serviceImport/commit.ts'), 'utf8');
    expect(commit).toContain('skipped: issues.length');
    expect(commit).not.toContain("issue.reason === 'Unchecked in preview.'");
  });

  it('writes a formula-safe error CSV and does not send notifications', () => {
    const csv = buildServiceImportErrorCsv([{ sourceRow: 2, name: '=cmd', reason: 'Skipped' }]);
    expect(csv).toContain("'=cmd");
    const commit = readFileSync(join(process.cwd(), 'lib/tenant/serviceImport/commit.ts'), 'utf8');
    const actions = readFileSync(
      join(process.cwd(), 'app/tenant/settings/services/importActions.ts'),
      'utf8',
    );
    expect(commit).not.toMatch(/sendTransactionalEmail|sendTransactionalSms|emitVisitWebhookEvent/);
    expect(actions).not.toMatch(
      /sendTransactionalEmail|sendTransactionalSms|emitVisitWebhookEvent/,
    );
    expect(actions).toContain("tenantRoleError(membership.role, 'admin')");
    expect(actions).toContain('membership.tenantId');
  });
});
