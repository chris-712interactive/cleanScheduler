'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import styles from './schedule.module.scss';

export function FieldEmployeeRestrictedNotice() {
  const [open, setOpen] = useState(true);
  if (!open) return null;

  return (
    <div className={styles.restrictedNotice} role="status">
      <p>
        That page is only available to workspace owners and admins. You were returned to your
        schedule.
      </p>
      <Button type="button" variant="secondary" size="sm" onClick={() => setOpen(false)}>
        Dismiss
      </Button>
    </div>
  );
}
