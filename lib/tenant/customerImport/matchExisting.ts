import { normalizePhoneToE164 } from '@/lib/sms/normalizePhoneNumber';
import { collapseWhitespace, propertyAddressKey } from '@/lib/tenant/customerImport/normalize';
import type {
  CustomerImportDisposition,
  CustomerImportDraft,
  CustomerImportDuplicateMode,
  CustomerImportOptions,
  CustomerImportPropertyDraft,
  ExistingCustomerRecord,
} from '@/lib/tenant/customerImport/types';

function emailKey(email: string | null | undefined): string | null {
  const value = email?.trim().toLowerCase() ?? '';
  return value || null;
}

function phoneValue(phone: string | null | undefined): string | null {
  if (!phone) return null;
  return normalizePhoneToE164(phone) ?? null;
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

export const LOGIN_DETAILS_UNCHANGED = 'login details not changed';

function textChanged(
  incoming: string | null | undefined,
  current: string | null | undefined,
): boolean {
  const next = collapseWhitespace(incoming ?? '');
  if (!next) return false;
  return next.toLowerCase() !== collapseWhitespace(current ?? '').toLowerCase();
}

export function disposeCustomerImportDrafts(
  drafts: CustomerImportDraft[],
  existing: ExistingCustomerRecord[],
  options: Pick<CustomerImportOptions, 'skipArchived'> & {
    duplicateMode?: CustomerImportDuplicateMode;
  },
): CustomerImportDisposition[] {
  const byRef = new Map<string, ExistingCustomerRecord>();
  const byEmail = new Map<string, ExistingCustomerRecord>();
  const byPhoneAndLast = new Map<string, ExistingCustomerRecord>();
  const byPhone = new Map<string, ExistingCustomerRecord[]>();
  const byNameStreet = new Map<string, ExistingCustomerRecord[]>();
  const propertyKeys = new Map<string, Set<string>>();

  for (const record of existing) {
    if (record.externalRef) byRef.set(record.externalRef, record);
    const email = emailKey(record.email);
    if (email && !byEmail.has(email)) byEmail.set(email, record);
    const phone = phoneValue(record.phone);
    const last = lastNameKey(record.lastName);
    if (phone && last && !byPhoneAndLast.has(`${phone}|${last}`)) {
      byPhoneAndLast.set(`${phone}|${last}`, record);
    }
    if (phone) {
      const list = byPhone.get(phone) ?? [];
      list.push(record);
      byPhone.set(phone, list);
    }
    const name = nameKey(record.firstName, record.lastName);
    if (name) {
      for (const property of record.properties) {
        const street = collapseWhitespace(property.addressLine1 ?? '').toLowerCase();
        if (!street) continue;
        const key = `${name}|${street}`;
        const list = byNameStreet.get(key) ?? [];
        list.push(record);
        byNameStreet.set(key, list);
      }
    }
    propertyKeys.set(
      record.customerId,
      new Set(
        record.properties
          .map((property) => propertyAddressKey(property.addressLine1, property.postalCode))
          .filter((key): key is string => Boolean(key)),
      ),
    );
  }

  return drafts.map((draft) =>
    disposeOne(draft, options, {
      byRef,
      byEmail,
      byPhoneAndLast,
      byPhone,
      byNameStreet,
      propertyKeys,
    }),
  );
}

function matchDraft(
  draft: CustomerImportDraft,
  indexes: {
    byRef: Map<string, ExistingCustomerRecord>;
    byEmail: Map<string, ExistingCustomerRecord>;
    byPhoneAndLast: Map<string, ExistingCustomerRecord>;
    byPhone: Map<string, ExistingCustomerRecord[]>;
    byNameStreet: Map<string, ExistingCustomerRecord[]>;
  },
): ExistingCustomerRecord | undefined {
  if (draft.externalRef) {
    const byRef = indexes.byRef.get(draft.externalRef);
    if (byRef) return byRef;
  }
  const email = emailKey(draft.email);
  if (email) {
    const byEmail = indexes.byEmail.get(email);
    if (byEmail) return byEmail;
  }

  const phone = phoneValue(draft.phone);
  const last = lastNameKey(draft.lastName);
  if (phone && last) {
    const exact = indexes.byPhoneAndLast.get(`${phone}|${last}`);
    if (exact) return exact;
    const unnamed = (indexes.byPhone.get(phone) ?? []).filter(
      (record) => !lastNameKey(record.lastName),
    );
    if (unnamed.length === 1) return unnamed[0];
  } else if (phone) {
    const matches = indexes.byPhone.get(phone) ?? [];
    if (matches.length === 1) return matches[0];
  }

  const name = nameKey(draft.firstName, draft.lastName);
  if (!name) return undefined;
  for (const property of draft.properties) {
    const street = collapseWhitespace(property.addressLine1 ?? '').toLowerCase();
    if (!street) continue;
    const hits = indexes.byNameStreet.get(`${name}|${street}`) ?? [];
    for (const hit of hits) {
      const draftPostal = (property.postalCode ?? '').replace(/\D/g, '').slice(0, 5);
      const existingPostal = hit.properties
        .filter((item) => collapseWhitespace(item.addressLine1 ?? '').toLowerCase() === street)
        .map((item) => (item.postalCode ?? '').replace(/\D/g, '').slice(0, 5))
        .find(Boolean);
      if (draftPostal && existingPostal && draftPostal !== existingPostal) continue;
      return hit;
    }
  }
  return undefined;
}

function loginDetailsDiffer(draft: CustomerImportDraft, match: ExistingCustomerRecord): boolean {
  return (
    textChanged(draft.firstName, match.firstName) ||
    textChanged(draft.lastName, match.lastName) ||
    textChanged(draft.email, match.email) ||
    textChanged(draft.phone, match.phone)
  );
}

function withLoginNote(
  draft: CustomerImportDraft,
  match: ExistingCustomerRecord,
): CustomerImportDraft {
  if (!loginDetailsDiffer(draft, match) || draft.warnings.includes(LOGIN_DETAILS_UNCHANGED)) {
    return draft;
  }
  return { ...draft, warnings: [...draft.warnings, LOGIN_DETAILS_UNCHANGED] };
}

function fieldsDiffer(draft: CustomerImportDraft, match: ExistingCustomerRecord): boolean {
  return (
    textChanged(draft.firstName, match.firstName) ||
    textChanged(draft.lastName, match.lastName) ||
    textChanged(draft.email, match.email) ||
    textChanged(draft.phone, match.phone) ||
    textChanged(draft.companyName, match.companyName) ||
    (Boolean(draft.internalNotes) &&
      !collapseWhitespace(match.internalNotes ?? '')
        .toLowerCase()
        .includes(collapseWhitespace(draft.internalNotes ?? '').toLowerCase())) ||
    (match.status != null && draft.status !== match.status) ||
    Boolean(draft.externalRef && match.externalRef == null)
  );
}

function disposeOne(
  draft: CustomerImportDraft,
  options: { skipArchived: boolean; duplicateMode?: CustomerImportDuplicateMode },
  indexes: {
    byRef: Map<string, ExistingCustomerRecord>;
    byEmail: Map<string, ExistingCustomerRecord>;
    byPhoneAndLast: Map<string, ExistingCustomerRecord>;
    byPhone: Map<string, ExistingCustomerRecord[]>;
    byNameStreet: Map<string, ExistingCustomerRecord[]>;
    propertyKeys: Map<string, Set<string>>;
  },
): CustomerImportDisposition {
  if (draft.skipReason === 'missing_name' || draft.skipReason === 'invalid') {
    return {
      draft,
      action: 'skip',
      matchedCustomerId: null,
      propertiesToAdd: [],
      skipReason: draft.skipReason,
    };
  }

  const match = matchDraft(draft, indexes);

  if (match) {
    const known = indexes.propertyKeys.get(match.customerId) ?? new Set<string>();
    const propertiesToAdd = draft.properties.filter((property) => {
      const key = propertyAddressKey(property.addressLine1, property.postalCode);
      if (!key || known.has(key)) return false;
      return true;
    });
    const mode = options.duplicateMode;

    if (mode === 'skip' || (mode !== 'update' && propertiesToAdd.length === 0)) {
      return {
        draft,
        action: 'skip',
        matchedCustomerId: match.customerId,
        propertiesToAdd: [],
        skipReason: 'duplicate',
      };
    }

    if (mode === 'update' && propertiesToAdd.length === 0 && !fieldsDiffer(draft, match)) {
      return {
        draft,
        action: 'skip',
        matchedCustomerId: match.customerId,
        propertiesToAdd: [],
        skipReason: 'duplicate',
      };
    }

    for (const property of propertiesToAdd) {
      const key = propertyAddressKey(property.addressLine1, property.postalCode);
      if (key) known.add(key);
    }
    indexes.propertyKeys.set(match.customerId, known);
    const hasPrimary = match.properties.length > 0 || known.size > propertiesToAdd.length;
    const properties = propertiesToAdd.map((property, index) => ({
      ...property,
      isPrimary: !hasPrimary && index === 0,
    }));

    if (mode === 'update') {
      return {
        draft: withLoginNote(draft, match),
        action: 'update',
        matchedCustomerId: match.customerId,
        matchedStatus: match.status === 'inactive' ? 'inactive' : 'active',
        propertiesToAdd: properties,
        skipReason: null,
      };
    }

    return {
      draft,
      action: 'add_properties',
      matchedCustomerId: match.customerId,
      propertiesToAdd: properties,
      skipReason: null,
    };
  }

  if (options.skipArchived && draft.status === 'inactive') {
    return {
      draft,
      action: 'skip',
      matchedCustomerId: null,
      propertiesToAdd: [],
      skipReason: 'archived',
    };
  }

  return {
    draft,
    action: 'create',
    matchedCustomerId: null,
    propertiesToAdd: withSinglePrimary(draft.properties),
    skipReason: null,
  };
}

function withSinglePrimary(
  properties: CustomerImportPropertyDraft[],
): CustomerImportPropertyDraft[] {
  let seenPrimary = false;
  return properties.map((property) => {
    const isPrimary = property.isPrimary && !seenPrimary;
    if (isPrimary) seenPrimary = true;
    return { ...property, isPrimary };
  });
}
