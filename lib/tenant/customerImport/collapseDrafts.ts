import { normalizePhoneToE164 } from '@/lib/sms/normalizePhoneNumber';
import {
  collapseWhitespace,
  joinUniqueNotes,
  propertyAddressKey,
} from '@/lib/tenant/customerImport/normalize';
import type { CustomerImportDraft } from '@/lib/tenant/customerImport/types';

function emailKey(email: string | null): string | null {
  const value = email?.trim().toLowerCase() ?? '';
  return value || null;
}

function phoneKey(draft: CustomerImportDraft): string | null {
  const phone = draft.phone ? (normalizePhoneToE164(draft.phone) ?? '') : '';
  if (!phone) return null;
  const last = collapseWhitespace(draft.lastName ?? '').toLowerCase();
  return last ? `${phone}|${last}` : phone;
}

function nameAddressKey(draft: CustomerImportDraft): string | null {
  const name = collapseWhitespace(`${draft.firstName} ${draft.lastName ?? ''}`).toLowerCase();
  const property = draft.properties.find((item) => item.addressLine1);
  const street = collapseWhitespace(property?.addressLine1 ?? '').toLowerCase();
  if (!name || !street) return null;
  return `${name}|${street}`;
}

function merge(into: CustomerImportDraft, extra: CustomerImportDraft): void {
  if (!into.firstName && extra.firstName) {
    into.firstName = extra.firstName;
    into.lastName = extra.lastName;
    delete into.skipReason;
  }
  if (!into.externalRef && extra.externalRef) into.externalRef = extra.externalRef;
  into.email = into.email ?? extra.email;
  into.phone = into.phone ?? extra.phone;
  into.companyName = into.companyName ?? extra.companyName;
  into.internalNotes = joinUniqueNotes([into.internalNotes, extra.internalNotes]);
  if (extra.status === 'inactive') into.status = 'inactive';
  into.warnings = [
    ...new Set([...into.warnings, ...extra.warnings, 'Merged another row for the same customer']),
  ];
  if (into.sourceRow == null || (extra.sourceRow != null && extra.sourceRow < into.sourceRow)) {
    into.sourceRow = extra.sourceRow;
  }
  for (const property of extra.properties) {
    const key = propertyAddressKey(property.addressLine1, property.postalCode);
    if (
      key &&
      into.properties.some(
        (candidate) => propertyAddressKey(candidate.addressLine1, candidate.postalCode) === key,
      )
    ) {
      continue;
    }
    into.properties.push({ ...property, isPrimary: into.properties.length === 0 });
  }
}

/** Fold rows that are the same person so one file cannot create two customers. */
export function collapseImportDrafts(drafts: CustomerImportDraft[]): CustomerImportDraft[] {
  const kept: CustomerImportDraft[] = [];
  const byRef = new Map<string, number>();
  const byEmail = new Map<string, number>();
  const byPhone = new Map<string, number>();
  const byName = new Map<string, number>();

  function indexAt(index: number, draft: CustomerImportDraft) {
    if (draft.externalRef) byRef.set(draft.externalRef, index);
    const email = emailKey(draft.email);
    if (email) byEmail.set(email, index);
    const phone = phoneKey(draft);
    if (phone) byPhone.set(phone, index);
    const name = nameAddressKey(draft);
    if (name) byName.set(name, index);
  }

  function find(draft: CustomerImportDraft): number | undefined {
    if (draft.externalRef && byRef.has(draft.externalRef)) return byRef.get(draft.externalRef);
    const email = emailKey(draft.email);
    if (email && byEmail.has(email)) return byEmail.get(email);
    const phone = phoneKey(draft);
    if (phone && byPhone.has(phone)) return byPhone.get(phone);
    const name = nameAddressKey(draft);
    if (name && byName.has(name)) return byName.get(name);
    return undefined;
  }

  for (const draft of drafts) {
    const existing = find(draft);
    if (existing == null) {
      const index = kept.length;
      kept.push(draft);
      indexAt(index, draft);
      continue;
    }
    merge(kept[existing]!, draft);
    indexAt(existing, kept[existing]!);
  }

  return kept;
}
