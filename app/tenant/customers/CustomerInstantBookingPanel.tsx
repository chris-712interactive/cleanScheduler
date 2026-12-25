'use client';

import { useActionState } from 'react';
import { Button } from '@/components/ui/Button';
import { useFeedbackToast } from '@/components/ui/FeedbackToast';
import {
  updateCustomerInstantBookingPermission,
  type InstantBookingPermissionState,
} from './instantBookingPermissionActions';
import styles from './customers.module.scss';

const initial: InstantBookingPermissionState = {};

export function CustomerInstantBookingPanel({
  tenantSlug,
  customerId,
  allowed,
  canEdit,
}: {
  tenantSlug: string;
  customerId: string;
  allowed: boolean;
  canEdit: boolean;
}) {
  const [state, formAction, pending] = useActionState(
    updateCustomerInstantBookingPermission,
    initial,
  );
  useFeedbackToast({
    error: state.error,
    success: state.success,
    successMessage: 'Instant booking permission saved.',
    pending,
  });

  return (
    <form action={formAction} className={styles.detailForm}>
      <input type="hidden" name="tenant_slug" value={tenantSlug} />
      <input type="hidden" name="customer_id" value={customerId} />
      <label className={styles.checkboxRow}>
        <input
          type="checkbox"
          name="instant_booking_allowed"
          defaultChecked={allowed}
          disabled={!canEdit || pending}
        />
        <span className={styles.checkboxLabel}>
          Allow this customer to instant book when Online booking is Hybrid
        </span>
      </label>
      {canEdit ? (
        <Button
          type="submit"
          variant="secondary"
          disabled={pending}
          className={styles.instantBookingSubmit}
        >
          {pending ? 'Saving…' : 'Save instant booking permission'}
        </Button>
      ) : (
        <p className={styles.sectionDescription}>
          Only owners and admins can change this permission.
        </p>
      )}
    </form>
  );
}
