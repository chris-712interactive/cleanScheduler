import { StatusPill } from '@/components/ui/StatusPill';
import {
  VISIT_DISPLAY_STATUS_LABEL,
  VISIT_DISPLAY_STATUS_TONE,
  visitDisplayStatus,
} from '@/lib/schedule/visitDisplayStatus';
import type { VisitStatus } from '@/lib/schedule/visitStatus';
import styles from './schedule.module.scss';

export function VisitStatusPill({
  status,
  checkedInAt = null,
  className,
}: {
  status: VisitStatus;
  checkedInAt?: string | null;
  className?: string;
}) {
  const display = visitDisplayStatus(status, checkedInAt);
  return (
    <StatusPill
      tone={VISIT_DISPLAY_STATUS_TONE[display]}
      className={[styles.visitStatusPill, className].filter(Boolean).join(' ')}
    >
      {VISIT_DISPLAY_STATUS_LABEL[display]}
    </StatusPill>
  );
}
