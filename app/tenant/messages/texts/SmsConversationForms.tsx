'use client';

import { useActionState } from 'react';
import { useFeedbackToast } from '@/components/ui/FeedbackToast';
import { Button } from '@/components/ui/Button';
import {
  assignSmsConversationCustomerAction,
  replyToSmsConversationAction,
  saveSmsInboundNumberAction,
  type SmsActionState,
} from './actions';
import styles from './texts.module.scss';

const initial: SmsActionState = {};

export function SmsReplyBox({
  tenantSlug,
  conversationId,
  disabled,
}: {
  tenantSlug: string;
  conversationId: string;
  disabled: boolean;
}) {
  const [state, formAction, pending] = useActionState(replyToSmsConversationAction, initial);
  useFeedbackToast({ error: state.error, success: state.success, pending });

  return (
    <form action={formAction} className={styles.replyForm}>
      <input type="hidden" name="tenant_slug" value={tenantSlug} />
      <input type="hidden" name="conversation_id" value={conversationId} />
      <label className={styles.replyLabel} htmlFor="sms-reply-body">
        Reply
      </label>
      <textarea
        id="sms-reply-body"
        name="body"
        className={styles.replyInput}
        rows={3}
        maxLength={1600}
        required
        disabled={disabled || pending}
        placeholder="Write a text reply"
      />
      <Button type="submit" disabled={disabled || pending}>
        {pending ? 'Sending…' : 'Send text'}
      </Button>
    </form>
  );
}

export function SmsCustomerPicker({
  tenantSlug,
  conversationId,
  choices,
}: {
  tenantSlug: string;
  conversationId: string;
  choices: { id: string; name: string }[];
}) {
  const [state, formAction, pending] = useActionState(assignSmsConversationCustomerAction, initial);
  useFeedbackToast({ error: state.error, success: state.success, pending });

  return (
    <form action={formAction} className={styles.numberForm}>
      <input type="hidden" name="tenant_slug" value={tenantSlug} />
      <input type="hidden" name="conversation_id" value={conversationId} />
      <label className={styles.replyLabel} htmlFor="sms-customer">
        Customer
      </label>
      <select
        id="sms-customer"
        name="customer_id"
        className={styles.numberInput}
        required
        disabled={pending}
      >
        <option value="">Choose a customer</option>
        {choices.map((choice) => (
          <option key={choice.id} value={choice.id}>
            {choice.name}
          </option>
        ))}
      </select>
      <Button type="submit" variant="secondary" disabled={pending}>
        {pending ? 'Saving…' : 'Assign customer'}
      </Button>
    </form>
  );
}

export function SmsInboundNumberForm({
  tenantSlug,
  currentNumber,
  canEdit,
}: {
  tenantSlug: string;
  currentNumber: string | null;
  canEdit: boolean;
}) {
  const [state, formAction, pending] = useActionState(saveSmsInboundNumberAction, initial);
  useFeedbackToast({ error: state.error, success: state.success, pending });

  if (!canEdit) {
    return <p className={styles.numberReadout}>Receiving number: {currentNumber ?? 'Not set'}</p>;
  }

  return (
    <form action={formAction} className={styles.numberForm}>
      <input type="hidden" name="tenant_slug" value={tenantSlug} />
      <label className={styles.replyLabel} htmlFor="sms-inbound-number">
        Receiving number
      </label>
      <input
        id="sms-inbound-number"
        name="sms_inbound_e164"
        className={styles.numberInput}
        defaultValue={currentNumber ?? ''}
        inputMode="tel"
        autoComplete="off"
        placeholder="+15555550100"
        disabled={pending}
      />
      <Button type="submit" variant="secondary" disabled={pending}>
        {pending ? 'Saving…' : 'Save number'}
      </Button>
    </form>
  );
}
