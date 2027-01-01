'use client';

import { useActionState } from 'react';
import { Button } from '@/components/ui/Button';
import { useFeedbackToast } from '@/components/ui/FeedbackToast';
import {
  submitCustomerPortalRequestAction,
  type CustomerPortalRequestFormState,
} from './requestActions';
import styles from './request.module.scss';

const initial: CustomerPortalRequestFormState = {};

export function CustomerPortalRequestForm({
  kind,
  customerId,
  properties,
  visitId,
  defaultPropertyId,
}: {
  kind: 'cleaning' | 'profile_change' | 'property_change' | 'cancel';
  customerId: string;
  properties?: { id: string; label: string }[];
  visitId?: string;
  defaultPropertyId?: string;
}) {
  const [state, action, pending] = useActionState(submitCustomerPortalRequestAction, initial);
  useFeedbackToast({ error: state.error, pending });

  return (
    <form action={action} className={styles.form}>
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="customer_id" value={customerId} />
      {visitId ? <input type="hidden" name="visit_id" value={visitId} /> : null}

      {kind === 'cleaning' || kind === 'property_change' ? (
        <label className={styles.field}>
          Property
          <select
            name="property_id"
            required
            defaultValue={defaultPropertyId ?? properties?.[0]?.id ?? ''}
          >
            {(properties ?? []).map((property) => (
              <option key={property.id} value={property.id}>
                {property.label}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      {kind === 'cleaning' ? (
        <>
          <label className={styles.field}>
            Service
            <input name="service_label" required maxLength={200} />
          </label>
          <label className={styles.field}>
            Preferred days or dates
            <input name="preferred_dates" required maxLength={500} />
          </label>
        </>
      ) : null}

      {kind === 'profile_change' ? (
        <label className={styles.field}>
          What should change
          <select name="change_field" defaultValue="phone">
            <option value="name">Name</option>
            <option value="email">Email</option>
            <option value="phone">Phone number</option>
            <option value="address">Address</option>
            <option value="other">Something else</option>
          </select>
        </label>
      ) : null}

      <label className={styles.field}>
        {kind === 'cancel' ? 'Why you want to cancel' : 'Notes'}
        <textarea name="details" rows={4} maxLength={4000} required={kind !== 'cleaning'} />
      </label>

      <Button type="submit" loading={pending}>
        {kind === 'cleaning'
          ? 'Send cleaning request'
          : kind === 'cancel'
            ? 'Ask to cancel'
            : 'Send change request'}
      </Button>
    </form>
  );
}
