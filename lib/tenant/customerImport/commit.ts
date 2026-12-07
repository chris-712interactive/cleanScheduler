import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { savePropertyGeocode } from '@/lib/geo/savePropertyGeocode';
import { PENDING_PROPERTY_GEOCODE } from '@/lib/geo/propertyGeocodePatch';
import { syncedFullNameFromParts } from '@/lib/tenant/customerIdentityName';
import type { CustomerImportDisposition } from '@/lib/tenant/customerImport/types';
import { loadTenantSegmentCapabilities } from '@/lib/tenant/loadTenantServiceSegment';
import type { SegmentCapabilities } from '@/lib/tenant/serviceSegment';
import {
  formatSegmentSkipSummary,
  splitPropertiesForSegment,
  type SegmentSkippedProperty,
} from '@/lib/tenant/customerImport/segmentSkips';

type Admin = SupabaseClient<Database>;

const BATCH_SIZE = 50;

export type CustomerImportWriteResult = {
  created: number;
  updated: number;
  propertiesAdded: number;
  failed: number;
  createdCustomerIds: string[];
  failedDispositions: CustomerImportDisposition[];
  error?: string;
  segmentSkips: SegmentSkippedProperty[];
  segmentSkipSummary: string | null;
};

type PropertyWrite = {
  id: string;
  addressLine1: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
};

async function deleteImportedCustomers(
  admin: Admin,
  customerIds: string[],
  identityIds: string[],
): Promise<void> {
  if (customerIds.length > 0) {
    await admin.from('tenant_customer_properties').delete().in('customer_id', customerIds);
    await admin.from('tenant_customer_profiles').delete().in('customer_id', customerIds);
    await admin.from('customer_tenant_links').delete().in('customer_id', customerIds);
    await admin.from('customers').delete().in('id', customerIds);
  }
  if (identityIds.length > 0) {
    await admin.from('customer_identities').delete().in('id', identityIds);
  }
}

async function insertCreateBatch(
  admin: Admin,
  tenantId: string,
  batch: CustomerImportDisposition[],
  capabilities: SegmentCapabilities,
): Promise<{
  created: number;
  propertiesAdded: number;
  customerIds: string[];
  error?: string;
  segmentSkips: SegmentSkippedProperty[];
}> {
  const prepared = batch.map((disposition) => {
    const identityId = randomUUID();
    const customerId = randomUUID();
    return { disposition, identityId, customerId };
  });

  const identityInsert = await admin.from('customer_identities').insert(
    prepared.map(({ disposition, identityId }) => ({
      id: identityId,
      email: disposition.draft.email,
      first_name: disposition.draft.firstName,
      last_name: disposition.draft.lastName,
      full_name: syncedFullNameFromParts(
        disposition.draft.firstName,
        disposition.draft.lastName ?? '',
      ),
      phone: disposition.draft.phone,
    })),
  );
  if (identityInsert.error) {
    return {
      created: 0,
      propertiesAdded: 0,
      customerIds: [],
      segmentSkips: [],
      error: identityInsert.error.message,
    };
  }

  const customerInsert = await admin.from('customers').insert(
    prepared.map(({ disposition, identityId, customerId }) => ({
      id: customerId,
      tenant_id: tenantId,
      customer_identity_id: identityId,
      external_ref: disposition.draft.externalRef,
      status: disposition.draft.status,
      imported_at: new Date().toISOString(),
    })),
  );
  if (customerInsert.error) {
    await deleteImportedCustomers(
      admin,
      [],
      prepared.map((row) => row.identityId),
    );
    return {
      created: 0,
      propertiesAdded: 0,
      customerIds: [],
      segmentSkips: [],
      error: customerInsert.error.message,
    };
  }

  const linkInsert = await admin.from('customer_tenant_links').insert(
    prepared.map(({ identityId, customerId }) => ({
      customer_identity_id: identityId,
      tenant_id: tenantId,
      customer_id: customerId,
      is_primary: true,
    })),
  );
  if (linkInsert.error) {
    await deleteImportedCustomers(
      admin,
      prepared.map((row) => row.customerId),
      prepared.map((row) => row.identityId),
    );
    return {
      created: 0,
      propertiesAdded: 0,
      customerIds: [],
      segmentSkips: [],
      error: linkInsert.error.message,
    };
  }

  const profileInsert = await admin.from('tenant_customer_profiles').insert(
    prepared.map(({ disposition, customerId }) => ({
      tenant_id: tenantId,
      customer_id: customerId,
      company_name: disposition.draft.companyName,
      internal_notes: disposition.draft.internalNotes,
      preferred_payment_method: 'card' as const,
      marketing_email_opt_in: false,
      sms_transactional_opt_in: false,
    })),
  );
  if (profileInsert.error) {
    await deleteImportedCustomers(
      admin,
      prepared.map((row) => row.customerId),
      prepared.map((row) => row.identityId),
    );
    return {
      created: 0,
      propertiesAdded: 0,
      customerIds: [],
      segmentSkips: [],
      error: profileInsert.error.message,
    };
  }

  const segmentSkips: SegmentSkippedProperty[] = [];
  const propertyRows = prepared.flatMap(({ disposition, customerId }) => {
    const split = splitPropertiesForSegment(capabilities, disposition.propertiesToAdd);
    segmentSkips.push(...split.skipped);
    return split.kept.map((property) => propertyInsertRow(tenantId, customerId, property));
  });

  if (propertyRows.length > 0) {
    const propertyInsert = await admin.from('tenant_customer_properties').insert(propertyRows);
    if (propertyInsert.error) {
      await deleteImportedCustomers(
        admin,
        prepared.map((row) => row.customerId),
        prepared.map((row) => row.identityId),
      );
      return {
        created: 0,
        propertiesAdded: 0,
        customerIds: [],
        segmentSkips,
        error: propertyInsert.error.message,
      };
    }
  }

  await geocodeProperties(admin, tenantId, propertyRows);
  return {
    created: prepared.length,
    propertiesAdded: propertyRows.length,
    customerIds: prepared.map((row) => row.customerId),
    segmentSkips,
  };
}

function propertyInsertRow(
  tenantId: string,
  customerId: string,
  property: CustomerImportDisposition['propertiesToAdd'][number],
) {
  return {
    id: randomUUID(),
    tenant_id: tenantId,
    customer_id: customerId,
    label: property.label,
    property_kind: property.kind,
    address_line1: property.addressLine1,
    address_line2: property.addressLine2,
    city: property.city,
    state: property.state,
    postal_code: property.postalCode,
    site_notes: property.siteNotes,
    is_primary: property.isPrimary,
    ...PENDING_PROPERTY_GEOCODE,
  };
}

async function geocodeProperties(
  admin: Admin,
  tenantId: string,
  rows: Array<{
    id: string;
    address_line1: string | null;
    city: string | null;
    state: string | null;
    postal_code: string | null;
  }>,
): Promise<void> {
  const pending: PropertyWrite[] = rows.map((row) => ({
    id: row.id,
    addressLine1: row.address_line1,
    city: row.city,
    state: row.state,
    postalCode: row.postal_code,
  }));
  for (const property of pending) {
    await savePropertyGeocode(admin, {
      tenantId,
      propertyId: property.id,
      address: {
        line1: property.addressLine1,
        city: property.city,
        state: property.state,
        postalCode: property.postalCode,
      },
    });
  }
}

export async function commitCustomerImport(input: {
  admin: Admin;
  tenantId: string;
  dispositions: CustomerImportDisposition[];
}): Promise<CustomerImportWriteResult> {
  const capabilities = await loadTenantSegmentCapabilities(input.admin, input.tenantId);
  const creates = input.dispositions.filter((row) => row.action === 'create');
  const updates = input.dispositions.filter((row) => row.action === 'update');
  const propertyAdds = input.dispositions.filter((row) => row.action === 'add_properties');
  let created = 0;
  let updated = 0;
  let propertiesAdded = 0;
  let failed = 0;
  const createdCustomerIds: string[] = [];
  const failedDispositions: CustomerImportDisposition[] = [];
  const segmentSkips: SegmentSkippedProperty[] = [];
  let error: string | undefined;

  for (let index = 0; index < creates.length; index += BATCH_SIZE) {
    const batch = creates.slice(index, index + BATCH_SIZE);
    const result = await insertCreateBatch(input.admin, input.tenantId, batch, capabilities);
    created += result.created;
    propertiesAdded += result.propertiesAdded;
    segmentSkips.push(...result.segmentSkips);
    if (result.error) {
      failed += batch.length;
      failedDispositions.push(...batch);
      error = result.error;
    } else {
      createdCustomerIds.push(...result.customerIds);
    }
  }

  for (const disposition of updates) {
    const result = await updateMatchedCustomer(
      input.admin,
      input.tenantId,
      disposition,
      capabilities,
    );
    segmentSkips.push(...result.segmentSkips);
    if (result.error) {
      failed += 1;
      failedDispositions.push(disposition);
      error = result.error;
    } else {
      updated += 1;
      propertiesAdded += result.propertiesAdded;
    }
  }

  const propertyRows = propertyAdds.flatMap((disposition) => {
    const split = splitPropertiesForSegment(capabilities, disposition.propertiesToAdd);
    segmentSkips.push(...split.skipped);
    return split.kept.map((property) =>
      propertyInsertRow(input.tenantId, disposition.matchedCustomerId!, property),
    );
  });

  for (let index = 0; index < propertyRows.length; index += BATCH_SIZE) {
    const batch = propertyRows.slice(index, index + BATCH_SIZE);
    const insert = await input.admin.from('tenant_customer_properties').insert(batch);
    if (insert.error) {
      failed += batch.length;
      error = insert.error.message;
    } else {
      propertiesAdded += batch.length;
      await geocodeProperties(input.admin, input.tenantId, batch);
    }
  }

  return {
    created,
    updated,
    propertiesAdded,
    failed,
    createdCustomerIds,
    failedDispositions,
    error,
    segmentSkips,
    segmentSkipSummary: formatSegmentSkipSummary(segmentSkips),
  };
}

async function updateMatchedCustomer(
  admin: Admin,
  tenantId: string,
  disposition: CustomerImportDisposition,
  capabilities: SegmentCapabilities,
): Promise<{ propertiesAdded: number; error?: string; segmentSkips: SegmentSkippedProperty[] }> {
  const customerId = disposition.matchedCustomerId;
  if (!customerId)
    return { propertiesAdded: 0, error: 'Matched customer is missing.', segmentSkips: [] };

  const customer = await admin
    .from('customers')
    .select('id, customer_identity_id, external_ref, status')
    .eq('id', customerId)
    .eq('tenant_id', tenantId)
    .maybeSingle();
  if (customer.error || !customer.data) {
    return {
      propertiesAdded: 0,
      segmentSkips: [],
      error: customer.error?.message ?? 'Matched customer is not in this workspace.',
    };
  }

  const draft = disposition.draft;
  const identityPatch: {
    first_name?: string;
    last_name?: string | null;
    full_name?: string;
    email?: string;
    phone?: string;
  } = {};
  if (draft.firstName) identityPatch.first_name = draft.firstName;
  if (draft.lastName) identityPatch.last_name = draft.lastName;
  if (draft.firstName || draft.lastName) {
    identityPatch.full_name =
      syncedFullNameFromParts(draft.firstName, draft.lastName ?? '') ?? draft.firstName;
  }
  if (draft.email) identityPatch.email = draft.email;
  if (draft.phone) identityPatch.phone = draft.phone;
  if (Object.keys(identityPatch).length > 0) {
    const identity = await admin
      .from('customer_identities')
      .update(identityPatch)
      .eq('id', customer.data.customer_identity_id);
    if (identity.error)
      return { propertiesAdded: 0, segmentSkips: [], error: identity.error.message };
  }

  const customerPatch: { external_ref?: string; status?: 'active' | 'inactive' } = {};
  if (draft.externalRef && !customer.data.external_ref)
    customerPatch.external_ref = draft.externalRef;
  if (draft.status !== customer.data.status) customerPatch.status = draft.status;
  if (Object.keys(customerPatch).length > 0) {
    const saved = await admin
      .from('customers')
      .update(customerPatch)
      .eq('id', customerId)
      .eq('tenant_id', tenantId);
    if (saved.error) return { propertiesAdded: 0, segmentSkips: [], error: saved.error.message };
  }

  if (draft.companyName || draft.internalNotes) {
    const profile = await admin
      .from('tenant_customer_profiles')
      .select('id, company_name, internal_notes')
      .eq('tenant_id', tenantId)
      .eq('customer_id', customerId)
      .maybeSingle();
    if (profile.error)
      return { propertiesAdded: 0, segmentSkips: [], error: profile.error.message };
    const notes =
      draft.internalNotes && profile.data?.internal_notes
        ? profile.data.internal_notes.includes(draft.internalNotes)
          ? profile.data.internal_notes
          : `${profile.data.internal_notes}\n${draft.internalNotes}`
        : (draft.internalNotes ?? profile.data?.internal_notes ?? null);
    const profilePatch = {
      company_name: draft.companyName || profile.data?.company_name || null,
      internal_notes: notes,
    };
    const saved = profile.data
      ? await admin
          .from('tenant_customer_profiles')
          .update(profilePatch)
          .eq('id', profile.data.id)
          .eq('tenant_id', tenantId)
      : await admin.from('tenant_customer_profiles').insert({
          tenant_id: tenantId,
          customer_id: customerId,
          ...profilePatch,
          preferred_payment_method: 'card',
          marketing_email_opt_in: false,
          sms_transactional_opt_in: false,
        });
    if (saved.error) return { propertiesAdded: 0, segmentSkips: [], error: saved.error.message };
  }

  const split = splitPropertiesForSegment(capabilities, disposition.propertiesToAdd);
  const propertyRows = split.kept.map((property) =>
    propertyInsertRow(tenantId, customerId, property),
  );
  if (propertyRows.length > 0) {
    const insert = await admin.from('tenant_customer_properties').insert(propertyRows);
    if (insert.error) {
      return { propertiesAdded: 0, segmentSkips: split.skipped, error: insert.error.message };
    }
    await geocodeProperties(admin, tenantId, propertyRows);
  }
  return { propertiesAdded: propertyRows.length, segmentSkips: split.skipped };
}
