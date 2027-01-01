'use client';

import Link from 'next/link';
import type { CSSProperties, DragEvent } from 'react';
import { ScheduleAssigneeAvatars } from '@/components/schedule/ScheduleAssigneeAvatars';
import { formatVisitTime } from '@/lib/datetime/formatInTimeZone';
import { compactCalendarAddress } from '@/lib/tenant/formatPropertyAddress';
import type { ScheduleVisitVM } from './TenantScheduleClient';
import { PropertyKindBadge } from '@/components/tenant/PropertyKindBadge';
import { propertyKindFamily } from '@/lib/tenant/serviceSegment';
import { visitDisplayStatusLabel } from '@/lib/schedule/visitDisplayStatus';
import styles from './schedule.module.scss';

function formatTimeRange(startsAt: string, endsAt: string, timeZone: string): string {
  return `${formatVisitTime(startsAt, timeZone)} – ${formatVisitTime(endsAt, timeZone)}`;
}

export function ScheduleVisitBlock({
  visit,
  tenantTimezone,
  topPct,
  heightPct,
  column,
  columnCount,
  distinguishSegments = false,
  returnTo = null,
  draggable = false,
  onDragStart,
  onDragEnd,
  onOpen,
  onEdit,
}: {
  visit: ScheduleVisitVM;
  tenantTimezone: string;
  topPct: number;
  heightPct: number;
  column: number;
  columnCount: number;
  distinguishSegments?: boolean;
  returnTo?: string | null;
  draggable?: boolean;
  onDragStart?: (event: DragEvent<HTMLAnchorElement>) => void;
  onDragEnd?: (event: DragEvent<HTMLAnchorElement>) => void;
  onOpen?: () => void;
  onEdit?: () => void;
}) {
  const timeLabel = formatTimeRange(visit.starts_at, visit.ends_at, tenantTimezone);
  const addressLabel = visit.siteLine ? compactCalendarAddress(visit.siteLine) : '';
  const cardWidth = `min(17rem, calc((100% - (${columnCount} + 1) * var(--space-2)) / ${columnCount}))`;
  const position: CSSProperties = {
    top: `${topPct}%`,
    height: `${heightPct}%`,
    left: `calc(var(--space-2) + ${column} * (${cardWidth} + var(--space-2)))`,
    width: cardWidth,
  };

  const href = returnTo
    ? `/schedule/${visit.id}?return=${encodeURIComponent(returnTo)}`
    : `/schedule/${visit.id}`;

  const card = (
    <Link
      href={href}
      draggable={draggable}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onClick={onOpen}
      className={onEdit ? styles.visitCardLink : styles.visitCard}
      data-segment={
        onEdit || !visit.propertyKind ? undefined : propertyKindFamily(visit.propertyKind)
      }
      style={onEdit ? undefined : position}
      aria-label={`${visit.customerName}, ${timeLabel}${visit.scheduleRisk === 'payment_failed' ? ', at risk, payment failed' : ''}, open appointment`}
    >
      <span className={styles.visitAccent} aria-hidden="true" />
      <div className={styles.visitCardMain}>
        <div className={styles.visitCardInfo}>
          <span className={styles.visitCustomer}>{visit.customerName}</span>
          <span
            className={[styles.visitAddress, !addressLabel ? styles.visitAddressEmpty : '']
              .filter(Boolean)
              .join(' ')}
            title={visit.siteLine || undefined}
          >
            {addressLabel || 'No address on file'}
          </span>
          <span className={styles.visitTime}>{timeLabel}</span>
          <span className={styles.visitTime}>
            {visitDisplayStatusLabel(visit.status, visit.checkedInAt)}
          </span>
          {visit.scheduleRisk === 'payment_failed' ? (
            <span className={styles.visitTime}>At risk · payment failed</span>
          ) : null}
          {visit.routeSequence != null ? (
            <span className={styles.visitTime}>Stop {visit.routeSequence}</span>
          ) : null}
          {distinguishSegments && visit.propertyKind ? (
            <PropertyKindBadge kind={visit.propertyKind} compact />
          ) : null}
        </div>

        {visit.assignees.length > 0 ? (
          <div className={styles.visitCardCrew}>
            <ScheduleAssigneeAvatars
              assignees={visit.assignees}
              size="calendar"
              maxVisible={2}
              layout="row"
              className={styles.visitCrewRow}
            />
          </div>
        ) : null}
      </div>
    </Link>
  );

  if (!onEdit) return card;

  return (
    <div
      className={`${styles.visitCard} ${styles.visitCardHasEdit}`}
      data-segment={visit.propertyKind ? propertyKindFamily(visit.propertyKind) : undefined}
      style={position}
    >
      {card}
      <button
        type="button"
        className={styles.visitCardEdit}
        aria-label="Edit repeating visit"
        onClick={onEdit}
      >
        Edit
      </button>
    </div>
  );
}
