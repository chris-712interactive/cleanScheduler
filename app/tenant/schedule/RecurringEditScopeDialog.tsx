'use client';

import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { SeriesPreviewList } from './SeriesPreviewList';
import type { SeriesPreviewVisit } from '@/lib/schedule/seriesVisitPreview';
import styles from './schedule.module.scss';

export function RecurringScopeForm({
  seriesVisit,
  action,
  className,
  children,
}: {
  seriesVisit: boolean;
  action: (payload: FormData) => void;
  className?: string;
  children: ReactNode;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const [open, setOpen] = useState(false);

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    if (!seriesVisit) return;
    const scope = new FormData(event.currentTarget).get('edit_scope');
    if (scope === 'occurrence' || scope === 'future') return;
    event.preventDefault();
    setOpen(true);
  };

  const choose = (scope: 'occurrence' | 'future') => {
    const form = formRef.current;
    const input = form?.querySelector<HTMLInputElement>('input[name="edit_scope"]');
    if (input) input.value = scope;
    setOpen(false);
    form?.requestSubmit();
  };

  return (
    <form ref={formRef} action={action} className={className} onSubmit={onSubmit}>
      <input type="hidden" name="edit_scope" defaultValue="" />
      {children}
      <RecurringEditScopeDialog
        open={open}
        formRef={formRef}
        onChoose={choose}
        onClose={() => setOpen(false)}
      />
    </form>
  );
}

export function RecurringEditScopeDialog({
  open,
  formRef,
  onChoose,
  onClose,
}: {
  open: boolean;
  formRef: RefObject<HTMLFormElement | null>;
  onChoose: (scope: 'occurrence' | 'future') => void;
  onClose: () => void;
}) {
  const titleId = useId();
  const firstButton = useRef<HTMLButtonElement>(null);
  const [preview, setPreview] = useState<SeriesPreviewVisit[] | null>(null);
  const [previewNote, setPreviewNote] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    firstButton.current?.focus();
    const form = formRef.current;
    const visitId = form?.querySelector<HTMLInputElement>('input[name="visit_id"]')?.value ?? '';
    if (!visitId) {
      setPreview(null);
      setPreviewNote(null);
      return;
    }
    const startsAt = form?.querySelector<HTMLInputElement>('input[name="starts_at"]')?.value ?? '';
    const endsAt = form?.querySelector<HTMLInputElement>('input[name="ends_at"]')?.value ?? '';
    const query = new URLSearchParams({ visit_id: visitId });
    if (startsAt) query.set('starts_at', startsAt);
    if (endsAt) query.set('ends_at', endsAt);
    const controller = new AbortController();
    setPreview(null);
    setPreviewNote('Loading the next 60 days…');
    void fetch(`/api/tenant/schedule/series-preview?${query}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) {
          setPreviewNote('The next 60 days could not be loaded. You can still choose a scope.');
          setPreview([]);
          return;
        }
        const body = (await response.json()) as {
          visits?: SeriesPreviewVisit[];
          note?: string | null;
        };
        setPreview(body.visits ?? []);
        setPreviewNote(body.note ?? null);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setPreviewNote('The next 60 days could not be loaded. You can still choose a scope.');
        setPreview([]);
      });
    return () => controller.abort();
  }, [formRef, open]);

  if (!open) return null;

  return (
    <div className={styles.scopeBackdrop}>
      <div className={styles.scopeDialog} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId} className={styles.scopeTitle}>
          Edit repeating visit
        </h2>
        <p className={styles.scopeCopy}>
          Apply this change to this visit only, or to this visit and every visit after it.
        </p>
        {preview ? (
          <SeriesPreviewList
            visits={preview}
            hint={
              previewNote ??
              'This and future visits keeps these dates, times, and cleaners for the next 60 days.'
            }
          />
        ) : previewNote ? (
          <p className={styles.seriesPreviewHint}>{previewNote}</p>
        ) : null}
        <div className={styles.scopeActions}>
          <button
            ref={firstButton}
            type="button"
            className={styles.scopeChoice}
            onClick={() => onChoose('occurrence')}
          >
            This visit only
          </button>
          <button type="button" className={styles.scopeChoice} onClick={() => onChoose('future')}>
            This and future visits
          </button>
        </div>
        <p className={styles.scopeNote}>
          Completed visits stay as they are. A future visit you already moved keeps its time. Past
          invoices are left alone.
        </p>
        <button type="button" className={styles.scopeCancel} onClick={onClose}>
          Cancel
        </button>
      </div>
    </div>
  );
}
