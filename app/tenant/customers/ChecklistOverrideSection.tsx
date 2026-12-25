'use client';

import { useActionState, useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { useFeedbackToast } from '@/components/ui/FeedbackToast';
import { ChecklistLinesEditor } from '@/components/visits/ChecklistLinesEditor';
import {
  preserveChecklistItemIds,
  resolveChecklistLayers,
  type ChecklistOverrideLayer,
  type ChecklistOverrideMode,
} from '@/lib/visits/checklistOverrides';
import type { ChecklistTemplateItem } from '@/lib/visits/visitChecklist';
import {
  saveChecklistOverrideAction,
  type ChecklistOverrideActionState,
} from './checklistOverrideActions';
import {
  emptyChecklistServiceToggleLabel,
  partitionResolvedChecklistServices,
} from './checklistPreview';
import styles from './checklistOverride.module.scss';

const initial: ChecklistOverrideActionState = {};

export type ChecklistPreviewService = {
  id: string;
  label: string;
  items: ChecklistTemplateItem[];
};

function sourceTag(source: string): string | null {
  if (source === 'customer') return 'Client';
  if (source === 'property') return 'Property';
  return null;
}

export function ChecklistOverrideSection({
  tenantSlug,
  customerId,
  propertyId,
  title,
  description,
  canEdit,
  ready,
  loadError = false,
  customerLayer,
  propertyLayer,
  services,
}: {
  tenantSlug: string;
  customerId: string;
  propertyId?: string | null;
  title: string;
  description: string;
  canEdit: boolean;
  ready: boolean;
  loadError?: boolean;
  customerLayer: ChecklistOverrideLayer | null;
  propertyLayer: ChecklistOverrideLayer | null;
  services: ChecklistPreviewService[];
}) {
  const saved = propertyId ? propertyLayer : customerLayer;
  const savedKey = `${saved?.mode ?? 'add'}:${(saved?.items ?? []).map((item) => `${item.id}:${item.label}`).join('|')}`;
  const [mode, setMode] = useState<ChecklistOverrideMode>(saved?.mode ?? 'add');
  const [lines, setLines] = useState((saved?.items ?? []).map((item) => item.label).join('\n'));
  const [showEmptyServices, setShowEmptyServices] = useState(false);
  const [state, formAction, pending] = useActionState(saveChecklistOverrideAction, initial);
  useFeedbackToast({
    error: state.error,
    success: state.success,
    successMessage: 'Saved',
    pending,
  });

  useEffect(() => {
    setMode(saved?.mode ?? 'add');
    setLines((saved?.items ?? []).map((item) => item.label).join('\n'));
  }, [savedKey, saved]);

  const previewLayer = useMemo(() => {
    let nextId = 0;
    return {
      mode,
      items: preserveChecklistItemIds(lines, saved?.items ?? [], () => `preview_${++nextId}`),
    };
  }, [lines, mode, saved]);

  const customerForPreview = propertyId ? customerLayer : previewLayer;
  const propertyForPreview = propertyId ? previewLayer : null;

  const headingId = propertyId ? `property-checklist-${propertyId}` : 'customer-checklist-heading';
  const resolvedServices = useMemo(
    () =>
      services.map((service) => {
        const resolved = resolveChecklistLayers({
          serviceItems: service.items,
          customer: customerForPreview,
          property: propertyForPreview,
        });
        return { ...service, resolved, resolvedCount: resolved.length };
      }),
    [customerForPreview, propertyForPreview, services],
  );
  const { withItems: filledServices, empty: emptyServices } =
    partitionResolvedChecklistServices(resolvedServices);
  const visibleServices = showEmptyServices
    ? [...filledServices, ...emptyServices]
    : filledServices;

  return (
    <section className={styles.section} aria-labelledby={title ? headingId : undefined}>
      <div className={styles.copy}>
        {title ? (
          <h3 id={headingId} className={styles.title}>
            {title}
          </h3>
        ) : null}
        <p className={styles.description}>{description}</p>
        {loadError ? (
          <p className={styles.note}>
            Saved checklists could not be loaded. Refresh this page before saving.
          </p>
        ) : ready ? null : (
          <p className={styles.note}>
            Saving needs the checklist override update on this workspace.
          </p>
        )}
      </div>
      {loadError ? null : (
        <form action={formAction} className={styles.form}>
          <input type="hidden" name="tenant_slug" value={tenantSlug} />
          <input type="hidden" name="customer_id" value={customerId} />
          {propertyId ? <input type="hidden" name="property_id" value={propertyId} /> : null}
          <fieldset className={styles.modes} disabled={!canEdit}>
            <legend className={styles.legend}>How this list is used</legend>
            <label className={styles.mode}>
              <input
                type="radio"
                name="mode"
                value="add"
                checked={mode === 'add'}
                onChange={() => setMode('add')}
              />
              Add extra tasks
            </label>
            <label className={styles.mode}>
              <input
                type="radio"
                name="mode"
                value="replace"
                checked={mode === 'replace'}
                onChange={() => setMode('replace')}
              />
              Replace the whole checklist
            </label>
          </fieldset>
          <ChecklistLinesEditor
            id={
              propertyId ? `property_checklist_${propertyId}` : `customer_checklist_${customerId}`
            }
            label="Checklist items"
            hint="One task per line, up to 20, each at most 120 characters. Leave this empty and choose Add extra tasks to remove the override. An empty replace list clears the checklist."
            value={lines}
            onValueChange={setLines}
            canEdit={canEdit}
            pending={pending}
            items={saved?.items ?? []}
            emptyText="No extra checklist yet."
            placeholder="Don't let the cat out"
            submit={
              <Button type="submit" size="sm" variant="secondary" disabled={pending}>
                Save checklist
              </Button>
            }
          />
        </form>
      )}
      {loadError ? null : (
        <div className={styles.preview}>
          <h4 className={styles.previewTitle}>Resolved checklist by service type</h4>
          {services.length === 0 ? (
            <p className={styles.note}>No active service types yet.</p>
          ) : (
            <>
              {filledServices.length === 0 && !showEmptyServices ? (
                <p className={styles.note}>No checklist items for these service types.</p>
              ) : (
                <ul className={styles.serviceList}>
                  {visibleServices.map((service) => (
                    <li key={service.id} className={styles.service}>
                      <p className={styles.serviceLabel}>{service.label}</p>
                      {service.resolved.length === 0 ? (
                        <p className={styles.note}>No checklist items.</p>
                      ) : (
                        <ul className={styles.itemList}>
                          {service.resolved.map((item) => {
                            const tag = sourceTag(item.source);
                            return (
                              <li key={`${service.id}:${item.id}`}>
                                {item.label}
                                {tag ? <span className={styles.tag}>{tag}</span> : null}
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {emptyServices.length > 0 ? (
                <button
                  type="button"
                  className={styles.emptyToggle}
                  aria-expanded={showEmptyServices}
                  onClick={() => setShowEmptyServices((open) => !open)}
                >
                  {emptyChecklistServiceToggleLabel(emptyServices.length, showEmptyServices)}
                </button>
              ) : null}
            </>
          )}
        </div>
      )}
    </section>
  );
}
