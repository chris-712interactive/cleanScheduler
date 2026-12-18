'use client';

import { useEffect, useState } from 'react';
import { Bell } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import styles from './supportPushToggle.module.scss';

type PushConfig = {
  configured: boolean;
  available: boolean;
  publicKey: string | null;
  endpoints: string[];
  unavailable?: boolean;
};

type Phase = 'loading' | 'ready' | 'working' | 'hidden';

function urlBase64ToBuffer(value: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (value.length % 4)) % 4);
  const base64 = (value + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let index = 0; index < raw.length; index += 1) {
    const code = raw.charCodeAt(index);
    bytes[index] = code;
  }
  return bytes;
}

async function currentEndpoint(): Promise<string | null> {
  if (!('serviceWorker' in navigator)) return null;
  const registration = await navigator.serviceWorker.getRegistration('/');
  const subscription = await registration?.pushManager.getSubscription();
  return subscription?.endpoint ?? null;
}

export function SupportPushToggle({ description }: { description: string }) {
  const [phase, setPhase] = useState<Phase>('loading');
  const [config, setConfig] = useState<PushConfig | null>(null);
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>(
    'unsupported',
  );
  const [subscribed, setSubscribed] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setPermission(typeof Notification === 'undefined' ? 'unsupported' : Notification.permission);

    async function load() {
      const response = await fetch('/api/messaging/push', { cache: 'no-store' });
      if (response.status === 401 || response.status === 403) {
        if (!cancelled) setPhase('hidden');
        return;
      }
      if (!response.ok) {
        if (!cancelled) {
          setNote('Closed-tab alerts could not be loaded.');
          setPhase('ready');
        }
        return;
      }
      const data = (await response.json()) as PushConfig;
      const endpoint = await currentEndpoint().catch(() => null);
      if (cancelled) return;
      setConfig(data);
      setSubscribed(Boolean(endpoint && data.endpoints?.includes(endpoint)));
      setPhase('ready');
    }

    load().catch(() => {
      if (!cancelled) {
        setNote('Closed-tab alerts could not be loaded.');
        setPhase('ready');
      }
    });

    return () => {
      cancelled = true;
    };
  }, []);

  if (phase === 'loading' || phase === 'hidden') return null;

  const configured = Boolean(config?.configured && config.publicKey);
  const unavailable = Boolean(config?.unavailable);

  async function turnOn() {
    if (!config?.publicKey) return;
    setPhase('working');
    setNote(null);
    try {
      if (
        typeof Notification === 'undefined' ||
        !('serviceWorker' in navigator) ||
        !('PushManager' in window)
      ) {
        setPermission('unsupported');
        setNote('This browser does not support push alerts.');
        return;
      }
      const nextPermission = await Notification.requestPermission();
      setPermission(nextPermission);
      if (nextPermission !== 'granted') {
        setNote('Notifications stay off until this browser allows them.');
        return;
      }
      const registration = await navigator.serviceWorker.register('/support-push-sw.js', {
        scope: '/',
      });
      const existing = await registration.pushManager.getSubscription();
      const subscription =
        existing ??
        (await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToBuffer(config.publicKey),
        }));
      const json = subscription.toJSON();
      const response = await fetch('/api/messaging/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          endpoint: subscription.endpoint,
          expirationTime: subscription.expirationTime,
          keys: json.keys,
        }),
      });
      const body = (await response.json().catch(() => null)) as {
        error?: string;
        ok?: boolean;
      } | null;
      if (!response.ok || !body?.ok) {
        setNote(body?.error ?? 'Could not turn on closed-tab alerts.');
        return;
      }
      setSubscribed(true);
      setConfig((current) =>
        current
          ? { ...current, endpoints: [...current.endpoints, subscription.endpoint] }
          : current,
      );
    } catch {
      setNote('Could not turn on closed-tab alerts.');
    } finally {
      setPhase('ready');
    }
  }

  async function turnOff() {
    setPhase('working');
    setNote(null);
    try {
      const registration =
        'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration('/') : null;
      const subscription = await registration?.pushManager.getSubscription();
      const endpoint = subscription?.endpoint;
      if (subscription) await subscription.unsubscribe();
      if (endpoint) {
        await fetch('/api/messaging/push', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ endpoint }),
        });
      }
      setSubscribed(false);
    } catch {
      setNote('Could not turn off closed-tab alerts.');
    } finally {
      setPhase('ready');
    }
  }

  let status = description;
  if (!configured) {
    status = 'Closed-tab alerts are off in this environment.';
  } else if (unavailable) {
    status = 'Closed-tab alerts need a database update before they can be turned on.';
  } else if (config && !config.available) {
    status = 'Closed-tab alerts could not be loaded.';
  } else if (permission === 'unsupported') {
    status = 'This browser does not support push alerts.';
  } else if (permission === 'denied') {
    status =
      'This browser is blocking notifications. Allow them in the browser settings to turn alerts on.';
  } else if (subscribed) {
    status = 'Closed-tab alerts are on for this browser.';
  }

  const canToggle =
    configured && !unavailable && permission !== 'unsupported' && permission !== 'denied';

  return (
    <div className={styles.bar}>
      <span className={styles.icon} aria-hidden>
        <Bell size={18} strokeWidth={1.75} />
      </span>
      <p className={styles.copy}>{note ?? status}</p>
      {canToggle ? (
        <Button
          type="button"
          size="sm"
          variant={subscribed ? 'ghost' : 'secondary'}
          disabled={phase === 'working'}
          onClick={() => {
            void (subscribed ? turnOff() : turnOn());
          }}
        >
          {subscribed ? 'Turn off' : 'Turn on alerts'}
        </Button>
      ) : null}
    </div>
  );
}
