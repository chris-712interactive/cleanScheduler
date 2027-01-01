'use client';

import { useCallback, useEffect, useMemo, useState, useTransition } from 'react';
import Link from 'next/link';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCorners,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
} from '@dnd-kit/core';
import { Check } from 'lucide-react';
import { FeedbackToasts } from '@/components/ui/FeedbackToast';
import type { QuoteListEmbedRow } from '@/lib/tenant/quoteEmbedTypes';
import { getQuoteBoardCardDisplay } from '@/lib/tenant/quoteBoardCardDisplay';
import { formatQuoteMoney } from '@/lib/tenant/quoteMoney';
import type { QuoteStatus } from '@/lib/tenant/quoteLabels';
import type { QuotePipelineStage } from '@/lib/tenant/quotePipelineStages';
import { isAcceptedSystemStage, stageDroppableId } from '@/lib/tenant/quotePipelineStages';
import {
  groupQuotesByStage,
  quoteBoardDisplayStatus,
  quoteIsExpiredForBoard,
} from '@/lib/tenant/quoteBoardGrouping';
import { markQuoteAcceptedByOffice, moveTenantQuoteToStage } from './actions';
import { quoteBoardDragAnnouncement } from '@/lib/tenant/quoteBoardAnnouncements';
import { QuoteDeliveryActions } from './QuoteDeliveryActions';
import { useQuoteDecisionRealtime } from './useQuoteDecisionRealtime';
import {
  PORTAL_INTERACTION_FLOWS,
  endPortalInteraction,
  startPortalInteraction,
} from '@/lib/performance/portalInteractionPerf';
import styles from './quotes.module.scss';

function QuoteCardStatusFootnote({
  status,
  needsScheduling,
}: {
  status: QuoteStatus;
  needsScheduling?: boolean;
}) {
  if (status === 'accepted' && needsScheduling) {
    return (
      <span className={[styles.boardCardStatusBadge, styles.boardCardStatusSchedule].join(' ')}>
        Schedule visit
      </span>
    );
  }
  if (status === 'accepted') {
    return (
      <span className={[styles.boardCardStatusBadge, styles.boardCardStatusAccepted].join(' ')}>
        <Check size={12} strokeWidth={2.5} aria-hidden />
        Accepted
      </span>
    );
  }
  if (status === 'declined') {
    return (
      <span className={[styles.boardCardStatusBadge, styles.boardCardStatusDeclined].join(' ')}>
        Declined
      </span>
    );
  }
  if (status === 'expired') {
    return (
      <span className={[styles.boardCardStatusBadge, styles.boardCardStatusExpired].join(' ')}>
        Expired
      </span>
    );
  }
  return null;
}

function BoardQuoteCardFace({
  quote,
  variant,
  needsScheduling,
}: {
  quote: QuoteListEmbedRow;
  variant: 'list' | 'overlay';
  needsScheduling?: boolean;
}) {
  const { headline, serviceLine, dateLabel } = getQuoteBoardCardDisplay(quote);

  return (
    <div className={styles.boardCardInner}>
      {variant === 'overlay' ? (
        <span className={styles.boardCardHeadlineStatic}>{headline}</span>
      ) : (
        <Link
          href={`/quotes/${quote.id}`}
          className={styles.boardCardHeadline}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {headline}
        </Link>
      )}
      {serviceLine ? <p className={styles.boardCardService}>{serviceLine}</p> : null}
      <p className={styles.boardCardAmount}>
        {formatQuoteMoney(quote.amount_cents, quote.currency)}
      </p>
      <div className={styles.boardCardFooter}>
        <span className={styles.boardCardDate}>
          {dateLabel}
          {` · v${quote.version_number}`}
        </span>
        <QuoteCardStatusFootnote
          status={quoteBoardDisplayStatus(quote) as QuoteStatus}
          needsScheduling={needsScheduling}
        />
      </div>
    </div>
  );
}

function BoardColumnHeader({ title, count }: { title: string; count: number }) {
  return (
    <header className={styles.boardColumnHeader}>
      <div className={styles.boardColumnTitleRow}>
        <h3 className={styles.boardColumnTitle}>{title}</h3>
        <span className={styles.boardColumnCount}>{count}</span>
      </div>
    </header>
  );
}

function DraggableQuoteCard({
  quote,
  pending,
  needsScheduling,
  tenantSlug,
  canManageQuotes,
  stages,
  onMove,
}: {
  quote: QuoteListEmbedRow;
  pending: boolean;
  needsScheduling?: boolean;
  tenantSlug: string;
  canManageQuotes: boolean;
  stages: QuotePipelineStage[];
  onMove: (quoteId: string, stageId: string) => void;
}) {
  const dragDisabled = quote.is_locked || quoteIsExpiredForBoard(quote);
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: quote.id,
    data: { type: 'quote', status: quote.status },
    disabled: dragDisabled,
  });

  return (
    <article
      ref={setNodeRef}
      className={[
        styles.boardCard,
        isDragging ? styles.boardCardDragging : '',
        pending ? styles.boardCardPending : '',
      ]
        .filter(Boolean)
        .join(' ')}
      {...listeners}
      {...attributes}
    >
      <BoardQuoteCardFace quote={quote} variant="list" needsScheduling={needsScheduling} />
      {canManageQuotes ? (
        <div className={styles.boardCardDelivery}>
          <QuoteDeliveryActions
            tenantSlug={tenantSlug}
            quoteId={quote.id}
            status={quoteBoardDisplayStatus(quote)}
            isLocked={quote.is_locked}
            supersededByQuoteId={quote.superseded_by_quote_id}
            size="sm"
          />
        </div>
      ) : null}
      {canManageQuotes && !dragDisabled ? (
        <div className={styles.boardCardMove} onPointerDown={(event) => event.stopPropagation()}>
          <label className={styles.boardCardMoveLabel} htmlFor={`move_desktop_${quote.id}`}>
            Move to
          </label>
          <select
            id={`move_desktop_${quote.id}`}
            className={styles.boardCardMoveSelect}
            value={quote.pipeline_stage_id ?? ''}
            disabled={pending}
            onChange={(event) => {
              const value = event.target.value;
              if (value && value !== quote.pipeline_stage_id) onMove(quote.id, value);
            }}
          >
            {stages.map((stage) => (
              <option key={stage.id} value={stage.id}>
                {stage.name}
              </option>
            ))}
          </select>
        </div>
      ) : null}
    </article>
  );
}

function BoardColumn({
  stage,
  quotes,
  pendingQuoteId,
  needsSchedulingQuoteIds,
  tenantSlug,
  canManageQuotes,
  stages,
  onMove,
}: {
  stage: QuotePipelineStage;
  quotes: QuoteListEmbedRow[];
  pendingQuoteId: string | null;
  needsSchedulingQuoteIds: Set<string>;
  tenantSlug: string;
  canManageQuotes: boolean;
  stages: QuotePipelineStage[];
  onMove: (quoteId: string, stageId: string) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: stageDroppableId(stage.id),
    data: { type: 'column', stageId: stage.id },
    disabled: isAcceptedSystemStage(stage),
  });

  return (
    <section
      ref={setNodeRef}
      className={[styles.boardColumn, isOver ? styles.boardColumnOver : '']
        .filter(Boolean)
        .join(' ')}
      aria-label={`${stage.name} quotes`}
    >
      <BoardColumnHeader title={stage.name} count={quotes.length} />
      <div className={styles.boardColumnBody}>
        {quotes.length === 0 ? (
          <p className={styles.boardColumnEmpty}>Drop quotes here</p>
        ) : (
          quotes.map((q) => (
            <DraggableQuoteCard
              key={q.id}
              quote={q}
              pending={pendingQuoteId === q.id}
              needsScheduling={needsSchedulingQuoteIds.has(q.id)}
              tenantSlug={tenantSlug}
              canManageQuotes={canManageQuotes}
              stages={stages}
              onMove={onMove}
            />
          ))
        )}
      </div>
    </section>
  );
}

function MobileColumn({
  stage,
  quotes,
  onMobileMove,
  pendingQuoteId,
  needsSchedulingQuoteIds,
  stages,
  tenantSlug,
  canManageQuotes,
}: {
  stage: QuotePipelineStage;
  quotes: QuoteListEmbedRow[];
  onMobileMove: (quoteId: string, stageId: string) => void;
  pendingQuoteId: string | null;
  needsSchedulingQuoteIds: Set<string>;
  stages: QuotePipelineStage[];
  tenantSlug: string;
  canManageQuotes: boolean;
}) {
  return (
    <section className={styles.boardColumn} aria-label={`${stage.name} quotes`}>
      <BoardColumnHeader title={stage.name} count={quotes.length} />
      <div className={styles.boardColumnBody}>
        {quotes.length === 0 ? (
          <p className={styles.boardColumnEmpty}>No quotes</p>
        ) : (
          quotes.map((q) => (
            <MobileQuoteCard
              key={q.id}
              quote={q}
              onMobileMove={onMobileMove}
              pending={pendingQuoteId === q.id}
              needsScheduling={needsSchedulingQuoteIds.has(q.id)}
              stages={stages}
              tenantSlug={tenantSlug}
              canManageQuotes={canManageQuotes}
            />
          ))
        )}
      </div>
    </section>
  );
}

function MobileQuoteCard({
  quote,
  onMobileMove,
  pending,
  needsScheduling,
  stages,
  tenantSlug,
  canManageQuotes,
}: {
  quote: QuoteListEmbedRow;
  onMobileMove: (quoteId: string, stageId: string) => void;
  pending: boolean;
  needsScheduling?: boolean;
  stages: QuotePipelineStage[];
  tenantSlug: string;
  canManageQuotes: boolean;
}) {
  return (
    <article
      className={[styles.boardCard, pending ? styles.boardCardPending : '']
        .filter(Boolean)
        .join(' ')}
    >
      <BoardQuoteCardFace quote={quote} variant="list" needsScheduling={needsScheduling} />
      {canManageQuotes ? (
        <div className={styles.boardCardDelivery}>
          <QuoteDeliveryActions
            tenantSlug={tenantSlug}
            quoteId={quote.id}
            status={quoteBoardDisplayStatus(quote)}
            isLocked={quote.is_locked}
            supersededByQuoteId={quote.superseded_by_quote_id}
            size="sm"
          />
        </div>
      ) : null}
      <div className={styles.boardCardMove}>
        <label className={styles.boardCardMoveLabel} htmlFor={`move_${quote.id}`}>
          Move to
        </label>
        <select
          id={`move_${quote.id}`}
          className={styles.boardCardMoveSelect}
          value={quote.pipeline_stage_id ?? ''}
          disabled={pending}
          onChange={(e) => {
            const v = e.target.value;
            if (v && v !== quote.pipeline_stage_id) onMobileMove(quote.id, v);
          }}
        >
          {stages.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </div>
    </article>
  );
}

export function QuotesBoard({
  tenantId,
  tenantSlug,
  quotes,
  stages,
  needsSchedulingQuoteIds,
  canManageQuotes,
}: {
  tenantId: string;
  tenantSlug: string;
  quotes: QuoteListEmbedRow[];
  stages: QuotePipelineStage[];
  needsSchedulingQuoteIds: Set<string>;
  canManageQuotes: boolean;
}) {
  const [localQuotes, setLocalQuotes] = useState(quotes);
  useEffect(() => {
    setLocalQuotes(quotes);
  }, [quotes]);

  useQuoteDecisionRealtime(
    tenantId,
    (row) => {
      setLocalQuotes((current) =>
        current.map((quote) =>
          quote.id === row.id
            ? {
                ...quote,
                status: row.status,
                pipeline_stage_id: row.pipeline_stage_id ?? quote.pipeline_stage_id,
                is_locked: row.is_locked,
              }
            : quote,
        ),
      );
    },
    'board',
  );

  const [isNarrow, setIsNarrow] = useState(false);
  const [narrowReady, setNarrowReady] = useState(false);
  const [mobileStageId, setMobileStageId] = useState<string | null>(null);
  const [boardError, setBoardError] = useState<string | null>(null);
  const [pendingQuoteId, setPendingQuoteId] = useState<string | null>(null);
  const [activeDragId, setActiveDragId] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const [undoMove, setUndoMove] = useState<{
    quoteId: string;
    previousStageId: string;
    title: string;
  } | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 8 },
    }),
    useSensor(KeyboardSensor),
  );

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)');
    const apply = () => setIsNarrow(mq.matches);
    apply();
    setNarrowReady(true);
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, []);

  const grouped = useMemo(() => groupQuotesByStage(localQuotes, stages), [localQuotes, stages]);
  const quoteById = useMemo(() => new Map(localQuotes.map((q) => [q.id, q])), [localQuotes]);
  const stageById = useMemo(() => new Map(stages.map((s) => [s.id, s])), [stages]);
  const selectedMobileStage =
    stages.find((stage) => stage.id === mobileStageId) ??
    stages.find((stage) => (grouped[stage.id] ?? []).length > 0) ??
    stages[0] ??
    null;

  const runMove = useCallback(
    (quoteId: string, stageId: string) => {
      const targetStage = stageById.get(stageId);
      const current = quoteById.get(quoteId);
      if (!targetStage || !current) return;
      if (current.pipeline_stage_id === stageId) return;

      if (isAcceptedSystemStage(targetStage)) {
        const confirmed = window.confirm(
          `Mark “${getQuoteBoardCardDisplay(current).headline}” accepted on the customer’s behalf?`,
        );
        if (!confirmed) return;
        setBoardError(null);
        setPendingQuoteId(quoteId);
        startTransition(async () => {
          const res = await markQuoteAcceptedByOffice(tenantSlug, quoteId);
          setPendingQuoteId(null);
          if (!res.ok) {
            setBoardError(res.error);
            return;
          }
          setLocalQuotes((prev) =>
            prev.map((q) =>
              q.id === quoteId ? { ...q, pipeline_stage_id: stageId, status: 'accepted' } : q,
            ),
          );
        });
        return;
      }

      if (targetStage.system_status === 'declined' || targetStage.on_enter_status === 'declined') {
        const confirmed = window.confirm(
          `Move “${getQuoteBoardCardDisplay(current).headline}” to Declined?`,
        );
        if (!confirmed) return;
      }

      setBoardError(null);
      setPendingQuoteId(quoteId);
      const previousQuotes = localQuotes;
      const previousStageId = current.pipeline_stage_id;

      setLocalQuotes((prev) =>
        prev.map((q) => (q.id === quoteId ? { ...q, pipeline_stage_id: stageId } : q)),
      );

      startPortalInteraction(PORTAL_INTERACTION_FLOWS.quotesBoardDrag, {
        quoteId,
        stageId,
      });

      startTransition(async () => {
        const res = await moveTenantQuoteToStage(tenantSlug, quoteId, stageId);
        setPendingQuoteId(null);
        endPortalInteraction(PORTAL_INTERACTION_FLOWS.quotesBoardDrag, { ok: res.ok });
        if (!res.ok) {
          setLocalQuotes(previousQuotes);
          setBoardError(res.error);
          return;
        }
        if (res.notifyFailed) {
          setBoardError(
            'The quote was marked sent, but the customer could not be notified. Use Resend quote to try again.',
          );
          return;
        }
        setBoardError(null);
        if (
          previousStageId &&
          (targetStage.system_status === 'declined' || targetStage.on_enter_status === 'declined')
        ) {
          setUndoMove({
            quoteId,
            previousStageId,
            title: getQuoteBoardCardDisplay(current).headline,
          });
        } else {
          setUndoMove(null);
        }
      });
    },
    [localQuotes, quoteById, stageById, tenantSlug],
  );

  const announcements: Announcements = {
    onDragStart({ active }) {
      const quote = quoteById.get(String(active.id));
      return quoteBoardDragAnnouncement({
        quoteTitle: quote ? getQuoteBoardCardDisplay(quote).headline : 'Quote',
        stageName: '',
        phase: 'start',
      });
    },
    onDragOver({ active, over }) {
      const quote = quoteById.get(String(active.id));
      const overId = over ? String(over.id) : '';
      const stageId = overId.startsWith('stage-')
        ? overId.replace('stage-', '')
        : (quoteById.get(overId)?.pipeline_stage_id ?? '');
      const stage = stageById.get(stageId);
      return quoteBoardDragAnnouncement({
        quoteTitle: quote ? getQuoteBoardCardDisplay(quote).headline : 'Quote',
        stageName: stage?.name ?? 'this stage',
        phase: 'over',
      });
    },
    onDragEnd({ active, over }) {
      const quote = quoteById.get(String(active.id));
      const overId = over ? String(over.id) : '';
      const stageId = overId.startsWith('stage-')
        ? overId.replace('stage-', '')
        : (quoteById.get(overId)?.pipeline_stage_id ?? '');
      const stage = stageById.get(stageId);
      return quoteBoardDragAnnouncement({
        quoteTitle: quote ? getQuoteBoardCardDisplay(quote).headline : 'Quote',
        stageName: stage?.name ?? 'this stage',
        phase: 'end',
      });
    },
    onDragCancel({ active }) {
      const quote = quoteById.get(String(active.id));
      return quoteBoardDragAnnouncement({
        quoteTitle: quote ? getQuoteBoardCardDisplay(quote).headline : 'Quote',
        stageName: '',
        phase: 'cancel',
      });
    },
  };

  const onDragEndInternal = useCallback(
    (event: DragEndEvent) => {
      const { active, over } = event;
      if (!over) return;

      const quoteId = String(active.id);
      const activeQuote = quoteById.get(quoteId);
      if (!activeQuote) return;

      const overId = String(over.id);
      let targetStageId: string | null = null;
      if (overId.startsWith('stage-')) {
        targetStageId = overId.replace('stage-', '');
      } else {
        const overQuote = quoteById.get(overId);
        targetStageId = overQuote?.pipeline_stage_id ?? null;
      }

      if (!targetStageId || targetStageId === activeQuote.pipeline_stage_id) return;
      runMove(quoteId, targetStageId);
    },
    [quoteById, runMove],
  );

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      setActiveDragId(null);
      onDragEndInternal(event);
    },
    [onDragEndInternal],
  );

  const narrow = narrowReady && isNarrow;

  const columns = stages.map((stage) => (
    <BoardColumn
      key={stage.id}
      stage={stage}
      quotes={grouped[stage.id] ?? []}
      pendingQuoteId={pendingQuoteId}
      needsSchedulingQuoteIds={needsSchedulingQuoteIds}
      tenantSlug={tenantSlug}
      canManageQuotes={canManageQuotes}
      stages={stages}
      onMove={runMove}
    />
  ));

  return (
    <div className={styles.boardWrap}>
      <FeedbackToasts messages={[boardError ? { title: boardError, variant: 'danger' } : null]} />
      {undoMove ? (
        <p className={styles.boardBannerMuted} role="status">
          Moved {undoMove.title} to Declined.{' '}
          <button
            type="button"
            className={styles.boardUndo}
            onClick={() => {
              const next = undoMove;
              setUndoMove(null);
              runMove(next.quoteId, next.previousStageId);
            }}
          >
            Undo
          </button>
        </p>
      ) : null}
      {isPending && pendingQuoteId ? (
        <p className={styles.boardBannerMuted} aria-live="polite">
          Updating…
        </p>
      ) : null}

      {narrow ? (
        <div className={styles.mobileBoard}>
          <div className={styles.mobileStageTabs} role="tablist" aria-label="Quote stages">
            {stages.map((stage) => {
              const count = (grouped[stage.id] ?? []).length;
              const selected = selectedMobileStage?.id === stage.id;
              return (
                <button
                  key={stage.id}
                  type="button"
                  role="tab"
                  id={`quote-stage-tab-${stage.id}`}
                  aria-selected={selected}
                  aria-controls={`quote-stage-panel-${stage.id}`}
                  className={styles.mobileStageTab}
                  data-active={selected || undefined}
                  onClick={() => setMobileStageId(stage.id)}
                >
                  <span className={styles.mobileStageTabLabel}>{stage.name}</span>
                  <span className={styles.mobileStageTabCount}>{count}</span>
                </button>
              );
            })}
          </div>
          {selectedMobileStage ? (
            <div
              role="tabpanel"
              id={`quote-stage-panel-${selectedMobileStage.id}`}
              aria-labelledby={`quote-stage-tab-${selectedMobileStage.id}`}
            >
              <MobileColumn
                stage={selectedMobileStage}
                quotes={grouped[selectedMobileStage.id] ?? []}
                onMobileMove={runMove}
                pendingQuoteId={pendingQuoteId}
                needsSchedulingQuoteIds={needsSchedulingQuoteIds}
                stages={stages}
                tenantSlug={tenantSlug}
                canManageQuotes={canManageQuotes}
              />
            </div>
          ) : null}
        </div>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCorners}
          accessibility={{ announcements }}
          onDragStart={(e) => setActiveDragId(String(e.active.id))}
          onDragCancel={() => setActiveDragId(null)}
          onDragEnd={handleDragEnd}
        >
          <div className={styles.board}>{columns}</div>
          <DragOverlay dropAnimation={{ duration: 200, easing: 'ease' }}>
            {activeDragId && quoteById.has(activeDragId) ? (
              <article className={[styles.boardCard, styles.boardCardDragOverlay].join(' ')}>
                <BoardQuoteCardFace quote={quoteById.get(activeDragId)!} variant="overlay" />
              </article>
            ) : null}
          </DragOverlay>
        </DndContext>
      )}
    </div>
  );
}
