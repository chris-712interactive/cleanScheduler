import { describe, expect, it } from 'vitest';
import { buildCustomerImportErrorCsv } from '@/lib/tenant/customerImport/errorCsv';
import { disposeCustomerImportDrafts } from '@/lib/tenant/customerImport/matchExisting';
import { parseCustomerImportCsv } from '@/lib/tenant/customerImport/parseCustomerImportCsv';
import type {
  CustomerImportDraft,
  ExistingCustomerRecord,
} from '@/lib/tenant/customerImport/types';

function parse(
  csv: string,
  source: 'auto' | 'jobber' | 'zenmaid' | 'housecall_pro' | 'generic' = 'auto',
) {
  return parseCustomerImportCsv(csv, { includeUnmatchedCustomFields: false, source });
}

function existing(
  partial: Partial<ExistingCustomerRecord> & Pick<ExistingCustomerRecord, 'customerId'>,
): ExistingCustomerRecord {
  return {
    externalRef: null,
    email: null,
    phone: null,
    firstName: null,
    lastName: null,
    properties: [],
    ...partial,
  };
}

describe('Housecall Pro customer export', () => {
  const csv = [
    'First Name,Last Name,Mobile Number,Email,Company,Job Title,Work Number,Tags,Notes,ID,Address_1 Street Line 1,Address_1 Street Line 2,Address_1 City,Address_1 State,Address_1 Postal Code,Address_1 Billing?,Address_1 Notes,Address_2 Street Line 1,Address_2 Street Line 2,Address_2 City,Address_2 State,Address_2 Postal Code,Address_2 Billing?,Address_2 Notes',
    'Nia,Import,239.555.0199,nia@example.com,Import LLC,Owner,,VIP,Gate code,hc-1,10 Palm St,Apt 2,Fort Myers,Florida,33901,No,Dog,20 Gulf Dr,,Naples,FL,34102,Yes,Bill here',
  ].join('\n');

  it('maps the ServiceTitan customers.xlsx columns and keeps a second address out of service when it is billing', () => {
    const parsed = parse(csv);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.parsed.source).toBe('housecall_pro');
    const draft = parsed.parsed.drafts[0];
    expect(draft?.externalRef).toBe('housecall:hc-1');
    expect(draft?.email).toBe('nia@example.com');
    expect(draft?.phone).toBe('+12395550199');
    expect(draft?.companyName).toBe('Import LLC');
    expect(draft?.properties).toHaveLength(1);
    expect(draft?.properties[0]).toEqual(
      expect.objectContaining({
        addressLine1: '10 Palm St',
        addressLine2: 'Apt 2',
        city: 'Fort Myers',
        state: 'FL',
        postalCode: '33901',
        isPrimary: true,
      }),
    );
    expect(draft?.internalNotes).toContain('Billing: 20 Gulf Dr, Naples, FL, 34102');
    expect(draft?.internalNotes).toContain('Tags: VIP');
    expect(draft?.warnings).toContain('Tags saved in notes');
  });

  it('rejects a Housecall Pro jobs export', () => {
    const parsed = parse('Invoice,HCP Id,First Name\n100,abc,Nia\n', 'auto');
    expect(parsed.ok).toBe(false);
  });
});

describe('ZenMaid contact export', () => {
  it('uses only the columns named in ZenMaid help and leaves email empty when that header is absent', () => {
    const csv = [
      'Customer ID,First Name,Full Name,Type,Created On,Most Recent Clean',
      'zm-1,Ada,Ada Example,Former,2020-01-01,2024-01-01',
      'zm-2,,Pat Example,Recurring,2020-01-01,2024-02-01',
    ].join('\n');
    const parsed = parse(csv);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.parsed.source).toBe('zenmaid');
    expect(parsed.parsed.mappingNote).toMatch(/does not publish email/i);
    const former = parsed.parsed.drafts.find((draft) => draft.externalRef === 'zenmaid:zm-1');
    const recurring = parsed.parsed.drafts.find((draft) => draft.externalRef === 'zenmaid:zm-2');
    expect(former?.status).toBe('inactive');
    expect(former?.email).toBeNull();
    expect(former?.phone).toBeNull();
    expect(former?.properties).toHaveLength(0);
    expect(recurring?.firstName).toBe('Pat');
    expect(recurring?.lastName).toBe('Example');
    expect(recurring?.warnings.some((warning) => warning.includes('Recurring'))).toBe(true);
  });

  it('maps an Email column when the file actually has one', () => {
    const csv = [
      'Customer ID,First Name,Full Name,Type,Created On,Most Recent Clean,Email',
      'zm-9,Ada,Ada Example,Recurring,2020-01-01,2024-01-01,Ada@Example.com',
    ].join('\n');
    const parsed = parse(csv, 'zenmaid');
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.parsed.drafts[0]?.email).toBe('ada@example.com');
  });
});

describe('customer CSV parsing edges', () => {
  it('handles a BOM, quoted commas, a blank row, and odd email and phone text', () => {
    const csv = [
      '\uFEFFFirst Name,Last Name,Email,Phone,Address',
      '"Ada, Jr.",Example,"Ada@Example.com, not-an-email, bee@example.com",(239) 555-0199 ext 12,"10 Palm St, Unit 2"',
      ',,,',
      '',
      'Bob,Blank,bob@example.com,2395550100,20 Oak Ave',
    ].join('\n');
    const parsed = parse(csv, 'generic');
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.parsed.drafts).toHaveLength(2);
    const ada = parsed.parsed.drafts[0];
    expect(ada?.firstName).toBe('Ada, Jr.');
    expect(ada?.email).toBe('ada@example.com');
    expect(ada?.internalNotes).toContain('bee@example.com');
    expect(ada?.phone).toBe('+12395550199');
    expect(ada?.properties[0]?.addressLine1).toBe('10 Palm St, Unit 2');
    expect(parsed.parsed.drafts[1]?.firstName).toBe('Bob');
  });

  it('reads a display name written as Name <email>', () => {
    const parsed = parse('Name,Email\nPat Example,Pat Example <pat@example.com>\n', 'generic');
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.parsed.drafts[0]?.email).toBe('pat@example.com');
    expect(parsed.parsed.drafts[0]?.firstName).toBe('Pat');
  });
});

describe('duplicate matching', () => {
  const draft: CustomerImportDraft = {
    source: 'generic',
    sourceRow: 2,
    externalRef: 'import:1',
    firstName: 'Nia',
    lastName: 'Import',
    email: 'nia@example.com',
    phone: '+12395550199',
    companyName: null,
    internalNotes: null,
    status: 'active',
    properties: [
      {
        label: '10 Palm St',
        kind: 'residential',
        addressLine1: '10 Palm St',
        addressLine2: null,
        city: 'Fort Myers',
        state: 'FL',
        postalCode: '33901',
        siteNotes: null,
        isPrimary: true,
      },
    ],
    warnings: [],
  };

  it('matches external id, then email, then phone and last name, then name and address', () => {
    const byRef = disposeCustomerImportDrafts(
      [draft],
      [existing({ customerId: 'by-ref', externalRef: 'import:1' })],
      { skipArchived: true, duplicateMode: 'skip' },
    );
    expect(byRef[0]?.matchedCustomerId).toBe('by-ref');

    const byEmail = disposeCustomerImportDrafts(
      [{ ...draft, externalRef: null }],
      [existing({ customerId: 'by-email', email: 'NIA@example.com', lastName: 'Other' })],
      { skipArchived: true, duplicateMode: 'skip' },
    );
    expect(byEmail[0]?.matchedCustomerId).toBe('by-email');

    const byPhone = disposeCustomerImportDrafts(
      [{ ...draft, externalRef: null, email: null }],
      [existing({ customerId: 'by-phone', phone: '+12395550199', lastName: 'Import' })],
      { skipArchived: true, duplicateMode: 'skip' },
    );
    expect(byPhone[0]?.matchedCustomerId).toBe('by-phone');

    const byName = disposeCustomerImportDrafts(
      [{ ...draft, externalRef: null, email: null, phone: null }],
      [
        existing({
          customerId: 'by-name',
          firstName: 'Nia',
          lastName: 'Import',
          properties: [{ addressLine1: '10 Palm St', postalCode: '33901' }],
        }),
      ],
      { skipArchived: true, duplicateMode: 'skip' },
    );
    expect(byName[0]?.matchedCustomerId).toBe('by-name');
    expect(byName[0]?.action).toBe('skip');
  });

  it('does not treat a shared phone as the same customer when both last names are present and different', () => {
    const dispositions = disposeCustomerImportDrafts(
      [{ ...draft, externalRef: null, email: null, lastName: 'Import' }],
      [
        existing({
          customerId: 'spouse',
          phone: '+12395550199',
          firstName: 'Ned',
          lastName: 'Other',
        }),
      ],
      { skipArchived: true, duplicateMode: 'skip' },
    );
    expect(dispositions[0]?.action).toBe('create');
  });

  it('skips a second pass of the same customer and can update when asked', () => {
    const skipped = disposeCustomerImportDrafts(
      [draft],
      [existing({ customerId: 'same', externalRef: 'import:1', email: 'nia@example.com' })],
      { skipArchived: true, duplicateMode: 'skip' },
    );
    expect(skipped[0]?.action).toBe('skip');
    expect(skipped[0]?.propertiesToAdd).toHaveLength(0);

    const updated = disposeCustomerImportDrafts(
      [{ ...draft, phone: '+12395550100' }],
      [
        existing({
          customerId: 'same',
          externalRef: 'import:1',
          email: 'nia@example.com',
          phone: '+12395550199',
          firstName: 'Nia',
          lastName: 'Import',
          properties: [{ addressLine1: '10 Palm St', postalCode: '33901' }],
        }),
      ],
      { skipArchived: true, duplicateMode: 'update' },
    );
    expect(updated[0]?.action).toBe('update');
    expect(updated[0]?.matchedCustomerId).toBe('same');
  });
});

describe('import error CSV', () => {
  it('prefixes formula characters so a spreadsheet treats the cell as text', () => {
    const csv = buildCustomerImportErrorCsv([
      {
        sourceRow: 2,
        name: '=HYPERLINK("http://example.test")',
        email: '+1@example.com',
        reason: '@SUM(A1)',
      },
      { sourceRow: 3, name: 'Ada Example', email: 'ada@example.com', reason: 'Missing name' },
    ]);
    expect(csv).toContain(`"'=HYPERLINK(""http://example.test"")"`);
    expect(csv).toContain("'+1@example.com");
    expect(csv).toContain("'@SUM(A1)");
    expect(csv).toContain('Ada Example');
    expect(csv).not.toContain(',=HYPERLINK');
  });
});
