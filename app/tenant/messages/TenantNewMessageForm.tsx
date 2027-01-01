'use client';

import { useMemo, useState, useTransition, type FormEvent, type KeyboardEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/Button';
import { SearchableSelect } from '@/components/ui/SearchableSelect';
import { useFeedbackToast } from '@/components/ui/FeedbackToast';
import { isMessageSendShortcut } from '@/lib/messaging/messageSendShortcut';
import type { OfficeComposeCustomer } from '@/lib/tenant/loadOfficeComposeCustomers';
import { startTenantSupportThreadAction } from './actions';
import styles from './support-messages.module.scss';

export function TenantNewMessageForm({
  tenantSlug,
  customers,
  defaultCustomerId,
  filter,
}: {
  tenantSlug: string;
  customers: OfficeComposeCustomer[];
  defaultCustomerId: string | null;
  filter: string;
}) {
  const initialCustomer =
    defaultCustomerId && customers.some((customer) => customer.id === defaultCustomerId)
      ? defaultCustomerId
      : '';
  const [customerId, setCustomerId] = useState(initialCustomer);
  const [channel, setChannel] = useState<'portal' | 'text'>('portal');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [delivery, setDelivery] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  useFeedbackToast({ error, success: delivery });

  const selected = useMemo(
    () => customers.find((customer) => customer.id === customerId) ?? null,
    [customerId, customers],
  );
  const textAllowed = selected?.textAllowed === true;
  const deliveryHint = channel === 'text' && textAllowed ? 'Text' : 'Portal and email';

  function send() {
    const text = body.trim();
    if (!customerId || !text) {
      setError('Pick a customer and write a message.');
      return;
    }
    if (channel === 'text' && !textAllowed) {
      setError(selected?.textReason ?? 'Texting is not available for this customer.');
      return;
    }

    setError(null);
    setDelivery(null);
    const formData = new FormData();
    formData.set('tenant_slug', tenantSlug);
    formData.set('customer_id', customerId);
    formData.set('subject', subject.trim());
    formData.set('body', text);
    formData.set('channel', channel === 'text' && textAllowed ? 'text' : 'portal');

    startTransition(async () => {
      const result = await startTenantSupportThreadAction(formData);
      if (result.error) {
        setError(result.error);
        return;
      }
      setDelivery(result.delivery ?? 'Message sent.');
      const search = new URLSearchParams({ filter });
      if (result.threadId) search.set('thread', result.threadId);
      if (result.conversationId) search.set('conversation', result.conversationId);
      if (defaultCustomerId) search.set('customer', defaultCustomerId);
      router.push(`/messages?${search.toString()}`);
      router.refresh();
    });
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    send();
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (!isMessageSendShortcut(event)) return;
    event.preventDefault();
    send();
  }

  return (
    <form className={styles.composeForm} onSubmit={onSubmit}>
      <SearchableSelect
        name="customer_id"
        label="Customer"
        options={customers.map((customer) => ({ value: customer.id, label: customer.name }))}
        value={customerId}
        onValueChange={(value) => {
          setCustomerId(value);
          setChannel('portal');
        }}
        placeholder="Search customers"
      />

      <fieldset className={styles.channelField}>
        <legend>How they will hear about it</legend>
        <label className={styles.channelOption}>
          <input
            type="radio"
            name="channel"
            value="portal"
            checked={channel === 'portal'}
            onChange={() => setChannel('portal')}
          />
          Portal and email
        </label>
        {textAllowed ? (
          <label className={styles.channelOption}>
            <input
              type="radio"
              name="channel"
              value="text"
              checked={channel === 'text'}
              onChange={() => setChannel('text')}
            />
            Text
          </label>
        ) : (
          <p className={styles.channelReason}>
            {selected
              ? (selected.textReason ?? 'Text is not available for this customer.')
              : 'Pick a customer to see whether a text can be sent.'}
          </p>
        )}
        <p className={styles.deliveryHint}>This message will go by {deliveryHint}.</p>
      </fieldset>

      {channel === 'portal' ? (
        <label className={styles.composeField}>
          <span>Subject</span>
          <input
            name="subject"
            type="text"
            className={styles.composeInput}
            value={subject}
            onChange={(event) => setSubject(event.target.value)}
            placeholder="Question about the next visit"
          />
        </label>
      ) : null}

      <label className={styles.composeField}>
        <span>Message</span>
        <textarea
          name="body"
          required
          className={styles.textarea}
          rows={5}
          maxLength={channel === 'text' ? 1600 : undefined}
          value={body}
          onChange={(event) => setBody(event.target.value)}
          onKeyDown={onKeyDown}
          aria-keyshortcuts="Meta+Enter Control+Enter"
        />
      </label>

      <div className={styles.composerRow}>
        <p className={styles.deliveryHint}>⌘/Ctrl + Enter to send</p>
        <Button type="submit" disabled={pending}>
          {pending ? 'Sending…' : 'Send'}
        </Button>
      </div>
    </form>
  );
}
