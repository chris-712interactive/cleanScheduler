'use client';

import { useActionState, useEffect, useRef, useState, useTransition } from 'react';
import { useFeedbackToast } from '@/components/ui/FeedbackToast';
import {
  ProofPhotoCapture,
  type ProofPhotoCaptureItem,
} from '@/components/visits/ProofPhotoCapture';
import {
  toggleVisitChecklistItemAction,
  uploadChecklistProofPhotoAction,
  type VisitChecklistActionState,
} from './visitChecklistActions';
import type { VisitChecklistItem } from '@/lib/visits/visitChecklist';
import { checklistProgress } from '@/lib/visits/visitChecklist';
import { FIELD_OFFLINE_MUTATION_MESSAGE } from '@/lib/schedule/fieldOfflineStatus';
import { useOnlineStatus } from '@/lib/schedule/useOnlineStatus';
import styles from './visitDetail.module.scss';

const initial: VisitChecklistActionState = {};

function ChecklistItemPhotos({
  tenantSlug,
  visitId,
  itemId,
}: {
  tenantSlug: string;
  visitId: string;
  itemId: string;
}) {
  const [photos, setPhotos] = useState<ProofPhotoCaptureItem[]>([]);
  const [phase, setPhase] = useState<'before' | 'after'>('after');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const uploaded = useRef(new Set<string>());
  useFeedbackToast({ error, pending });

  return (
    <div className={styles.checklistPhotos}>
      <label className={styles.checklistPhase}>
        Photo timing
        <select
          value={phase}
          onChange={(event) => setPhase(event.target.value as 'before' | 'after')}
        >
          <option value="before">Before</option>
          <option value="after">After</option>
        </select>
      </label>
      <ProofPhotoCapture
        photos={photos}
        maxCount={3}
        onPhotosChange={(next) => {
          setPhotos(next);
          for (const photo of next) {
            if (uploaded.current.has(photo.id)) continue;
            uploaded.current.add(photo.id);
            const body = new FormData();
            body.set('tenant_slug', tenantSlug);
            body.set('visit_id', visitId);
            body.set('proof_photo_checklist_item_id', itemId);
            body.set('proof_photo_phase', phase);
            body.append('proof_photos', photo.file);
            setPending(true);
            void uploadChecklistProofPhotoAction(body)
              .then((result) => {
                setPending(false);
                if (result.error) {
                  uploaded.current.delete(photo.id);
                  setError(result.error);
                }
              })
              .catch(() => {
                setPending(false);
                uploaded.current.delete(photo.id);
                setError('Could not upload this photo. Try a smaller JPG, PNG, or WebP.');
              });
          }
        }}
      />
    </div>
  );
}

export function VisitChecklistPanel({
  tenantSlug,
  visitId,
  items: initialItems,
  readOnly = false,
  allowItemPhotos = false,
}: {
  tenantSlug: string;
  visitId: string;
  items: VisitChecklistItem[];
  readOnly?: boolean;
  allowItemPhotos?: boolean;
}) {
  const online = useOnlineStatus();
  const [items, setItems] = useState(initialItems);
  const [, startTransition] = useTransition();
  const [state, formAction, pending] = useActionState(toggleVisitChecklistItemAction, initial);
  useFeedbackToast({ error: state.error, pending });
  const progress = checklistProgress(items);

  useEffect(() => {
    setItems(initialItems);
  }, [initialItems]);

  useEffect(() => {
    if (state.items) setItems(state.items);
  }, [state.items]);

  if (items.length === 0) return null;

  const locked = readOnly || !online;

  return (
    <section className={styles.checklistPanel} aria-labelledby="visit-checklist-heading">
      {online ? null : (
        <p className={styles.fieldVisitMoment} role="status">
          {FIELD_OFFLINE_MUTATION_MESSAGE}
        </p>
      )}
      <div className={styles.checklistHeader}>
        <h3 id="visit-checklist-heading" className={styles.checklistTitle}>
          Visit checklist
        </h3>
        <span className={styles.checklistProgress}>{progress.label} done</span>
      </div>
      <ul className={styles.checklistList}>
        {items.map((item) => (
          <li key={item.id} className={styles.checklistItemBlock}>
            <label className={styles.checklistItem}>
              <input
                type="checkbox"
                checked={item.done}
                disabled={locked || pending}
                onChange={(event) => {
                  const done = event.target.checked;
                  setItems((current) =>
                    current.map((row) =>
                      row.id === item.id
                        ? { ...row, done, done_at: done ? new Date().toISOString() : null }
                        : row,
                    ),
                  );
                  startTransition(() => {
                    const fd = new FormData();
                    fd.set('tenant_slug', tenantSlug);
                    fd.set('visit_id', visitId);
                    fd.set('item_id', item.id);
                    fd.set('done', done ? 'true' : 'false');
                    formAction(fd);
                  });
                }}
              />
              <span>
                <span className={item.done ? styles.checklistLabelDone : undefined}>
                  {item.label}
                </span>
                {item.source === 'customer' ? (
                  <span className={styles.checklistSource}>Client</span>
                ) : null}
                {item.source === 'property' ? (
                  <span className={styles.checklistSource}>Property</span>
                ) : null}
              </span>
            </label>
            {allowItemPhotos && !locked ? (
              <ChecklistItemPhotos tenantSlug={tenantSlug} visitId={visitId} itemId={item.id} />
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
