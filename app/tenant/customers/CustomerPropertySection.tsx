'use client';

import Link from 'next/link';
import { useActionState, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useFeedbackToast } from '@/components/ui/FeedbackToast';
import { useServerActionPropertiesPatch } from '@/lib/hooks/useServerActionPropertiesPatch';
import {
  applyCustomerPropertiesPatch,
  type CustomerPropertyVM,
} from '@/lib/tenant/customerPropertyPatch';
import { geocodeNotice } from '@/lib/geo/geocodeStatus';
import { buildScheduleConsultationPath } from '@/lib/tenant/customerConsultation';
import type { PropertyConsultationPrompt } from '@/lib/tenant/propertyConsultationRequest';
import { customerLocationDomId } from '@/lib/tenant/customerLocationHref';
import { formatPropertyAddressLine } from '@/lib/tenant/formatPropertyAddress';
import {
  propertyKindSelectOptions,
  segmentLocationsDescription,
  type TenantServiceSegment,
} from '@/lib/tenant/serviceSegment';
import { useTenantSegmentCapabilities } from '@/lib/tenant/useTenantSegmentCapabilities';
import { PropertyKindBadge } from '@/components/tenant/PropertyKindBadge';
import type { ServiceZoneOption } from '@/lib/tenant/serviceZones';
import {
  emptyPropertyAccessCodes,
  type PropertyAccessCodes,
} from '@/lib/tenant/propertyAccessCodes';
import type { SchedulingFacts } from '@/lib/schedule/optimizer/preferences';
import {
  addCustomerProperty,
  updateCustomerProperty,
  setPrimaryCustomerProperty,
  deleteCustomerProperty,
  type PropertyFormState,
} from './propertyActions';
import { PropertySchedulingForm } from './CustomerSchedulingPanel';
import { ChecklistOverrideSection, type ChecklistPreviewService } from './ChecklistOverrideSection';
import type { ChecklistOverrideLayer } from '@/lib/visits/checklistOverrides';
import { VisitQualityEventList } from '@/components/visits/VisitQualityEventList';
import { qualityEventCountLabel, type QualityEventRecord } from '@/lib/visits/visitQualityEvents';
import styles from './customers.module.scss';

const initial: PropertyFormState = {};

function zoneLabel(zones: ServiceZoneOption[], zoneId: string | null): string | null {
  if (!zoneId) return null;
  return zones.find((z) => z.id === zoneId)?.name ?? null;
}

function LocationCard({ propertyId, children }: { propertyId: string; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const card = ref.current;
    if (!card) return;
    if (window.location.hash === `#${customerLocationDomId(propertyId)}`) card.open = true;
  }, [propertyId]);
  return (
    <details ref={ref} id={customerLocationDomId(propertyId)} className={styles.propertyCard}>
      {children}
    </details>
  );
}

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className={styles.field}>
      <label className={styles.label} htmlFor={id}>
        {label}
      </label>
      {children}
    </div>
  );
}

function PropertyKindField({
  id,
  defaultValue,
  options,
}: {
  id: string;
  defaultValue: string;
  options: { value: string; label: string }[];
}) {
  const [explicit, setExplicit] = useState(false);
  const selected = options.some((option) => option.value === defaultValue)
    ? defaultValue
    : (options[0]?.value ?? defaultValue);
  return (
    <Field id={id} label="Property type">
      <select
        id={id}
        name="property_kind"
        className={styles.input}
        defaultValue={selected}
        onChange={() => setExplicit(true)}
      >
        {options.map(({ value, label }) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
      <input type="hidden" name="property_kind_explicit" value={explicit ? '1' : '0'} />
    </Field>
  );
}

function CrewSizeField({ id, defaultValue }: { id: string; defaultValue: number }) {
  return (
    <Field id={id} label="Crew size">
      <input
        id={id}
        name="required_crew_size"
        className={styles.input}
        type="number"
        min={1}
        max={8}
        step={1}
        inputMode="numeric"
        defaultValue={defaultValue}
      />
    </Field>
  );
}

function ServiceZoneSelect({
  id,
  zones,
  defaultValue,
}: {
  id: string;
  zones: ServiceZoneOption[];
  defaultValue: string | null;
}) {
  if (zones.length === 0) return null;

  return (
    <Field id={id} label="Service zone">
      <select
        id={id}
        name="service_zone_id"
        className={styles.input}
        defaultValue={defaultValue ?? ''}
      >
        <option value="">— None —</option>
        {zones.map((zone) => (
          <option key={zone.id} value={zone.id}>
            {zone.name}
            {!zone.is_active ? ' (inactive)' : ''}
          </option>
        ))}
      </select>
    </Field>
  );
}

export function CustomerPropertySection({
  tenantSlug,
  customerId,
  properties: initialProperties,
  serviceZones,
  accessCodesByPropertyId,
  employees,
  customerScheduling,
  schedulingOverrides,
  propertyConsultations = {},
  serviceSegment = 'both',
  checklistEnabled = false,
  canEditChecklist = false,
  checklistReady = false,
  checklistLoadError = false,
  customerChecklist = null,
  propertyChecklists = {},
  checklistServices = [],
  complaintsByPropertyId = {},
}: {
  tenantSlug: string;
  customerId: string;
  properties: CustomerPropertyVM[];
  serviceZones: ServiceZoneOption[];
  accessCodesByPropertyId: Record<string, PropertyAccessCodeView>;
  employees: { id: string; label: string }[];
  customerScheduling: SchedulingFacts;
  schedulingOverrides: Record<string, unknown>;
  propertyConsultations?: Record<string, PropertyConsultationPrompt>;
  serviceSegment?: TenantServiceSegment;
  checklistEnabled?: boolean;
  canEditChecklist?: boolean;
  checklistReady?: boolean;
  checklistLoadError?: boolean;
  customerChecklist?: ChecklistOverrideLayer | null;
  propertyChecklists?: Record<string, ChecklistOverrideLayer>;
  checklistServices?: ChecklistPreviewService[];
  complaintsByPropertyId?: Record<string, QualityEventRecord[]>;
}) {
  const capabilities = useTenantSegmentCapabilities(serviceSegment);
  const propertyKindOptions = propertyKindSelectOptions(capabilities);
  const [properties, setProperties] = useState(initialProperties);
  const [addLocationOpen, setAddLocationOpen] = useState(false);

  useEffect(() => {
    setProperties(initialProperties);
  }, [initialProperties]);

  const onPropertiesPatch = useCallback(
    (patch: Parameters<typeof applyCustomerPropertiesPatch>[1]) => {
      setProperties((current) => applyCustomerPropertiesPatch(current, patch));
    },
    [],
  );

  const sorted = [...properties].sort((a, b) => {
    if (a.is_primary !== b.is_primary) return a.is_primary ? -1 : 1;
    return 0;
  });

  return (
    <div className={styles.propertySection}>
      <div className={styles.propertyList}>
        {sorted.length === 0 ? (
          <p className={styles.empty}>
            No service locations yet. Use <strong>Add location</strong> when you need another site —
            quotes and visits attach here.
          </p>
        ) : (
          sorted.map((p) => {
            const zoneName = zoneLabel(serviceZones, p.service_zone_id);
            const geocode = geocodeNotice({
              reason: p.geocode_reason,
              latitude: p.latitude,
              longitude: p.longitude,
              accuracy: p.geocode_accuracy,
              addressParts: [p.address_line1, p.city, p.state, p.postal_code],
            });
            const consultation = propertyConsultations[p.id];
            const propertyComplaints = complaintsByPropertyId[p.id] ?? [];
            const complaintSummary = qualityEventCountLabel(propertyComplaints);
            return (
              <LocationCard key={p.id} propertyId={p.id}>
                <summary className={styles.propertySummary}>
                  <span className={styles.propertyTitle}>
                    {p.label?.trim() || 'Unnamed location'}
                    {p.is_primary ? <span className={styles.primaryBadge}>Primary</span> : null}
                    {geocode.badge ? (
                      <span className={styles.geocodeBadge}>{geocode.badge}</span>
                    ) : null}
                    {consultation ? (
                      <span className={styles.geocodeBadge}>
                        {consultation.phase === 'scheduled'
                          ? 'Consultation scheduled'
                          : 'Consultation needed'}
                      </span>
                    ) : null}
                  </span>
                  <span className={styles.propertyMeta}>
                    <PropertyKindBadge kind={p.property_kind} compact />
                    {zoneName ? ` · ${zoneName}` : ''}
                    {p.community_name?.trim() ? ` · ${p.community_name.trim()}` : ''} ·{' '}
                    {formatPropertyAddressLine(p) || 'No address on file'}
                    {schedulingOverrides[p.id] != null ? ' · Custom schedule' : ''}
                  </span>
                  {complaintSummary ? (
                    <span className={styles.propertyMeta}>{complaintSummary}</span>
                  ) : null}
                  {geocode.note ? <span className={styles.geocodeNote}>{geocode.note}</span> : null}
                  {consultation?.phase === 'needs_scheduling' ? (
                    <span className={styles.consultationRequestNote}>
                      This customer asked to add this location.{' '}
                      <Link href={buildScheduleConsultationPath(customerId, p.id)}>
                        Schedule a consultation
                      </Link>
                    </span>
                  ) : consultation?.phase === 'scheduled' && consultation.visitId ? (
                    <span className={styles.consultationRequestNote}>
                      A consultation is booked for this location.{' '}
                      <Link href={`/schedule/${consultation.visitId}`}>Open consultation</Link>
                    </span>
                  ) : null}
                </summary>

                <div className={styles.propertyBody}>
                  {propertyComplaints.length > 0 ? (
                    <section aria-label={`Complaints for ${p.label?.trim() || 'this location'}`}>
                      <h3 className={styles.sectionTitle}>Complaints</h3>
                      <VisitQualityEventList
                        events={propertyComplaints}
                        status="ok"
                        empty="No complaints for this location."
                        linkVisits
                      />
                    </section>
                  ) : null}
                  <EditPropertyForm
                    kindOptions={propertyKindSelectOptions(capabilities, p.property_kind)}
                    tenantSlug={tenantSlug}
                    customerId={customerId}
                    property={p}
                    serviceZones={serviceZones}
                    accessCodes={
                      accessCodesByPropertyId[p.id] ?? {
                        codes: emptyPropertyAccessCodes(),
                        unreadable: false,
                      }
                    }
                    employees={employees}
                    customerScheduling={customerScheduling}
                    schedulingOverride={schedulingOverrides[p.id] ?? null}
                    onPropertiesPatch={onPropertiesPatch}
                    secondaryActions={
                      <>
                        {!p.is_primary ? (
                          <SetPrimaryForm
                            tenantSlug={tenantSlug}
                            customerId={customerId}
                            propertyId={p.id}
                            onPropertiesPatch={onPropertiesPatch}
                          />
                        ) : null}
                        <DeletePropertyForm
                          tenantSlug={tenantSlug}
                          customerId={customerId}
                          propertyId={p.id}
                          onPropertiesPatch={onPropertiesPatch}
                        />
                      </>
                    }
                  />
                  {checklistEnabled ? (
                    <ChecklistOverrideSection
                      tenantSlug={tenantSlug}
                      customerId={customerId}
                      propertyId={p.id}
                      title="Checklist"
                      description="Extra tasks for this location, or a full list that replaces the client and service-type checklists here."
                      canEdit={canEditChecklist}
                      ready={checklistReady}
                      loadError={checklistLoadError}
                      customerLayer={customerChecklist}
                      propertyLayer={propertyChecklists[p.id] ?? null}
                      services={checklistServices}
                    />
                  ) : null}
                </div>
              </LocationCard>
            );
          })
        )}
      </div>

      {addLocationOpen ? (
        <div className={styles.collapsibleFormBlock}>
          <AddPropertyForm
            kindOptions={propertyKindOptions}
            locationDescription={segmentLocationsDescription(capabilities)}
            tenantSlug={tenantSlug}
            customerId={customerId}
            hasAny={sorted.length > 0}
            serviceZones={serviceZones}
            onPropertiesPatch={onPropertiesPatch}
            onAdded={() => setAddLocationOpen(false)}
            onCancel={() => setAddLocationOpen(false)}
          />
        </div>
      ) : (
        <button
          type="button"
          className={styles.secondaryBtn}
          onClick={() => setAddLocationOpen(true)}
        >
          Add location
        </button>
      )}
    </div>
  );
}

type PatchHandler = (patch: Parameters<typeof applyCustomerPropertiesPatch>[1]) => void;

export type PropertyAccessCodeView = {
  codes: PropertyAccessCodes;
  unreadable: boolean;
};

function AccessCodeFields({ idPrefix, view }: { idPrefix: string; view: PropertyAccessCodeView }) {
  if (view.unreadable) {
    return (
      <p className={styles.error} role="alert">
        Entry codes are saved for this location but could not be read.
      </p>
    );
  }

  return (
    <div className={styles.codeBlock}>
      <input type="hidden" name="save_access_codes" value="1" />
      <div className={styles.codeBlockHeader}>
        <span className={styles.label}>Entry codes</span>
        <p className={styles.sectionDescription}>
          Optional. Encrypted. Office and crew can see them. Customers cannot.
        </p>
      </div>
      <div className={styles.codeGrid}>
        <Field id={`${idPrefix}_gate`} label="Gate code">
          <input
            id={`${idPrefix}_gate`}
            name="gate_code"
            className={styles.input}
            maxLength={80}
            autoComplete="off"
            spellCheck={false}
            defaultValue={view.codes.gateCode}
          />
        </Field>
        <Field id={`${idPrefix}_door`} label="Door code">
          <input
            id={`${idPrefix}_door`}
            name="door_code"
            className={styles.input}
            maxLength={80}
            autoComplete="off"
            spellCheck={false}
            defaultValue={view.codes.doorCode}
          />
        </Field>
        <Field id={`${idPrefix}_garage`} label="Garage code">
          <input
            id={`${idPrefix}_garage`}
            name="garage_code"
            className={styles.input}
            maxLength={80}
            autoComplete="off"
            spellCheck={false}
            defaultValue={view.codes.garageCode}
          />
        </Field>
      </div>
    </div>
  );
}

function SetPrimaryForm({
  tenantSlug,
  customerId,
  propertyId,
  onPropertiesPatch,
}: {
  tenantSlug: string;
  customerId: string;
  propertyId: string;
  onPropertiesPatch: PatchHandler;
}) {
  const [state, action, pending] = useActionState(setPrimaryCustomerProperty, initial);
  useFeedbackToast({
    error: state.error,
    success: state.success,
    successMessage: 'Updated.',
    pending,
  });
  useServerActionPropertiesPatch(state.success, state.propertiesPatch, onPropertiesPatch);
  return (
    <form action={action} className={styles.inlineForm}>
      <input type="hidden" name="tenant_slug" value={tenantSlug} />
      <input type="hidden" name="customer_id" value={customerId} />
      <input type="hidden" name="property_id" value={propertyId} />
      <button type="submit" className={styles.secondaryBtn} disabled={pending}>
        {pending ? '…' : 'Set as primary'}
      </button>
    </form>
  );
}

function DeletePropertyForm({
  tenantSlug,
  customerId,
  propertyId,
  onPropertiesPatch,
}: {
  tenantSlug: string;
  customerId: string;
  propertyId: string;
  onPropertiesPatch: PatchHandler;
}) {
  const [state, action, pending] = useActionState(deleteCustomerProperty, initial);
  useFeedbackToast({
    error: state.error,
    success: state.success,
    successMessage: 'Updated.',
    pending,
  });
  useServerActionPropertiesPatch(state.success, state.propertiesPatch, onPropertiesPatch);
  return (
    <form action={action} className={styles.inlineForm}>
      <input type="hidden" name="tenant_slug" value={tenantSlug} />
      <input type="hidden" name="customer_id" value={customerId} />
      <input type="hidden" name="property_id" value={propertyId} />
      <button type="submit" className={styles.dangerBtn} disabled={pending}>
        {pending ? '…' : 'Delete'}
      </button>
    </form>
  );
}

function EditPropertyForm({
  tenantSlug,
  customerId,
  property,
  serviceZones,
  accessCodes,
  employees,
  customerScheduling,
  schedulingOverride,
  onPropertiesPatch,
  secondaryActions,
  kindOptions,
}: {
  tenantSlug: string;
  customerId: string;
  property: CustomerPropertyVM;
  serviceZones: ServiceZoneOption[];
  accessCodes: PropertyAccessCodeView;
  employees: { id: string; label: string }[];
  customerScheduling: SchedulingFacts;
  schedulingOverride: unknown;
  onPropertiesPatch: PatchHandler;
  secondaryActions?: ReactNode;
  kindOptions: { value: string; label: string }[];
}) {
  const [state, action, pending] = useActionState(updateCustomerProperty, initial);
  useFeedbackToast({
    error: state.error,
    success: state.success,
    successMessage: 'Updated.',
    pending,
  });
  useServerActionPropertiesPatch(state.success, state.propertiesPatch, onPropertiesPatch);
  const id = property.id;
  const formId = `edit-property-${id}`;
  return (
    <>
      <form id={formId} action={action} className={styles.detailForm}>
        <input type="hidden" name="tenant_slug" value={tenantSlug} />
        <input type="hidden" name="customer_id" value={customerId} />
        <input type="hidden" name="property_id" value={id} />

        <div className={serviceZones.length > 0 ? styles.fieldRow3 : styles.fieldRow}>
          <Field id={`pl_${id}`} label="Label">
            <input
              id={`pl_${id}`}
              name="label"
              className={styles.input}
              defaultValue={property.label ?? ''}
              placeholder="Oak St Airbnb, HQ, etc."
            />
          </Field>
          <PropertyKindField
            id={`pk_${id}`}
            defaultValue={property.property_kind}
            options={kindOptions}
          />
          <ServiceZoneSelect
            id={`sz_${id}`}
            zones={serviceZones}
            defaultValue={property.service_zone_id}
          />
        </div>
        <CrewSizeField id={`crew_${id}`} defaultValue={property.required_crew_size} />
        <p className={styles.sectionHint}>
          How many cleaners a visit at this location needs. A consultation or quote updates this
          number.
        </p>

        <div className={styles.fieldRow}>
          <Field id={`a1_${id}`} label="Address line 1">
            <input
              id={`a1_${id}`}
              name="address_line1"
              className={styles.input}
              defaultValue={property.address_line1 ?? ''}
            />
          </Field>
          <Field id={`a2_${id}`} label="Address line 2">
            <input
              id={`a2_${id}`}
              name="address_line2"
              className={styles.input}
              defaultValue={property.address_line2 ?? ''}
            />
          </Field>
        </div>

        <Field id={`community_${id}`} label="Community name (optional)">
          <input
            id={`community_${id}`}
            name="community_name"
            className={styles.input}
            defaultValue={property.community_name ?? ''}
            placeholder="Oakridge Estates"
          />
        </Field>
        <Field id={`building_${id}`} label="Building or suite (optional)">
          <input
            id={`building_${id}`}
            name="building_name"
            className={styles.input}
            defaultValue={property.building_name ?? ''}
            placeholder="Tower B, unit 4"
          />
        </Field>
        <p className={styles.sectionHint}>
          Use this when the home is in a gated community or named neighborhood. It is shown to field
          employees and is not part of the street address.
        </p>

        <div className={styles.fieldRowCity}>
          <Field id={`city_${id}`} label="City">
            <input
              id={`city_${id}`}
              name="city"
              className={styles.input}
              defaultValue={property.city ?? ''}
            />
          </Field>
          <Field id={`st_${id}`} label="State">
            <input
              id={`st_${id}`}
              name="state"
              className={styles.input}
              defaultValue={property.state ?? ''}
            />
          </Field>
          <Field id={`zip_${id}`} label="Postal code">
            <input
              id={`zip_${id}`}
              name="postal_code"
              className={styles.input}
              defaultValue={property.postal_code ?? ''}
            />
          </Field>
        </div>

        <Field id={`sn_${id}`} label="Site notes">
          <textarea
            id={`sn_${id}`}
            name="site_notes"
            className={styles.textareaCompact}
            defaultValue={property.site_notes ?? ''}
            placeholder="Access, parking, pets"
          />
        </Field>

        <AccessCodeFields idPrefix={`codes_${id}`} view={accessCodes} />
      </form>
      <div className={styles.formFooter}>
        <button type="submit" form={formId} className={styles.submit} disabled={pending}>
          {pending ? 'Saving…' : 'Save location'}
        </button>
        {secondaryActions ? <div className={styles.formFooterEnd}>{secondaryActions}</div> : null}
      </div>
      <PropertySchedulingForm
        tenantSlug={tenantSlug}
        customerId={customerId}
        propertyId={id}
        customerFacts={customerScheduling}
        override={schedulingOverride}
        employees={employees}
      />
    </>
  );
}

function AddPropertyForm({
  tenantSlug,
  customerId,
  hasAny,
  serviceZones,
  onPropertiesPatch,
  onAdded,
  onCancel,
  kindOptions,
  locationDescription,
}: {
  tenantSlug: string;
  customerId: string;
  hasAny: boolean;
  serviceZones: ServiceZoneOption[];
  onPropertiesPatch: PatchHandler;
  onAdded: () => void;
  onCancel: () => void;
  kindOptions: { value: string; label: string }[];
  locationDescription: string;
}) {
  const [state, action, pending] = useActionState(addCustomerProperty, initial);
  useFeedbackToast({
    error: state.error,
    success: state.success,
    successMessage: 'Updated.',
    pending,
  });
  useServerActionPropertiesPatch(state.success, state.propertiesPatch, onPropertiesPatch);

  useEffect(() => {
    if (state.success) {
      onAdded();
    }
  }, [state.success, onAdded]);

  return (
    <div className={styles.sectionCard}>
      <header className={styles.sectionHeader}>
        <h4 className={styles.sectionTitle}>Add service location</h4>
        <p className={styles.sectionDescription}>{locationDescription}</p>
      </header>
      <form action={action} className={styles.detailForm}>
        <input type="hidden" name="tenant_slug" value={tenantSlug} />
        <input type="hidden" name="customer_id" value={customerId} />

        <div className={serviceZones.length > 0 ? styles.fieldRow3 : styles.fieldRow}>
          <Field id="new_prop_label" label="Label">
            <input
              id="new_prop_label"
              name="label"
              className={styles.input}
              placeholder="e.g. Branch office · Unit 4"
            />
          </Field>
          <PropertyKindField
            id="new_prop_kind"
            defaultValue={kindOptions[0]?.value ?? 'residential'}
            options={kindOptions}
          />
          <ServiceZoneSelect id="new_service_zone" zones={serviceZones} defaultValue={null} />
        </div>
        <CrewSizeField id="new_prop_crew" defaultValue={1} />
        <p className={styles.sectionHint}>
          How many cleaners a visit at this location needs. A consultation or quote updates this
          number.
        </p>

        <div className={styles.fieldRow}>
          <Field id="new_a1" label="Address line 1">
            <input id="new_a1" name="address_line1" className={styles.input} />
          </Field>
          <Field id="new_a2" label="Address line 2">
            <input id="new_a2" name="address_line2" className={styles.input} />
          </Field>
        </div>

        <Field id="new_community" label="Community name (optional)">
          <input
            id="new_community"
            name="community_name"
            className={styles.input}
            placeholder="Oakridge Estates"
          />
        </Field>
        <Field id="new_building" label="Building or suite (optional)">
          <input
            id="new_building"
            name="building_name"
            className={styles.input}
            placeholder="Tower B, unit 4"
          />
        </Field>
        <p className={styles.sectionHint}>
          Gated community or neighborhood name. Shown on jobs for field employees.
        </p>

        <div className={styles.fieldRowCity}>
          <Field id="new_city" label="City">
            <input id="new_city" name="city" className={styles.input} />
          </Field>
          <Field id="new_state" label="State">
            <input id="new_state" name="state" className={styles.input} />
          </Field>
          <Field id="new_zip" label="Postal code">
            <input id="new_zip" name="postal_code" className={styles.input} />
          </Field>
        </div>

        <Field id="new_site" label="Site notes">
          <textarea
            id="new_site"
            name="site_notes"
            className={styles.textareaCompact}
            placeholder="Access, parking, pets"
          />
        </Field>

        <AccessCodeFields
          idPrefix="new_codes"
          view={{ codes: emptyPropertyAccessCodes(), unreadable: false }}
        />

        {hasAny ? (
          <label className={styles.checkboxRow}>
            <input type="checkbox" name="set_primary" />
            <span>Set as primary service location</span>
          </label>
        ) : null}

        <div className={styles.formFooter}>
          <button type="submit" className={styles.submit} disabled={pending}>
            {pending ? 'Adding…' : 'Add location'}
          </button>
          <button type="button" className={styles.secondaryBtn} onClick={onCancel}>
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
