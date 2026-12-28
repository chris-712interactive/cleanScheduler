'use client';

import { useActionState, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/Button';
import { useFeedbackToast } from '@/components/ui/FeedbackToast';
import { StatusPill } from '@/components/ui/StatusPill';
import { toggleWebsitePublishAction, type WebsiteActionState } from './actions';
import styles from './website-settings.module.scss';

export function WebsitePublishCard({
  tenantSlug,
  isPublished,
  previewUrl,
  trialPreview,
}: {
  tenantSlug: string;
  isPublished: boolean;
  previewUrl: string;
  trialPreview: boolean;
}) {
  const router = useRouter();
  const [published, setPublished] = useState(isPublished);
  const [publishState, publishAction, publishPending] = useActionState<
    WebsiteActionState,
    FormData
  >(toggleWebsitePublishAction, {});
  useFeedbackToast({
    error: publishState.error,
    success: publishState.success,
    pending: publishPending,
  });

  useEffect(() => {
    setPublished(isPublished);
  }, [isPublished]);

  useEffect(() => {
    if (!publishState.success) return;
    if (typeof publishState.isPublished === 'boolean') {
      setPublished(publishState.isPublished);
    }
    router.refresh();
  }, [publishState.success, publishState.isPublished, router]);

  return (
    <section className={styles.statusBar}>
      <div className={styles.statusBarMain}>
        <StatusPill tone={published ? 'success' : 'neutral'}>
          {published ? 'Live' : 'Draft'}
        </StatusPill>
        <Link href={previewUrl} className={styles.statusBarUrl} target="_blank" rel="noreferrer">
          {previewUrl}
        </Link>
        {trialPreview ? (
          <span className={styles.statusBarHint}>Preview only until you subscribe</span>
        ) : (
          <span className={styles.statusBarHint}>
            {published
              ? 'The public site is live. Unpublish hides every page, including pages marked Published.'
              : 'The public site is hidden. Publish makes the site live and publishes draft pages.'}
          </span>
        )}
      </div>

      <div className={styles.statusBarActions}>
        <form action={publishAction}>
          <input type="hidden" name="tenant_slug" value={tenantSlug} />
          <input type="hidden" name="publish" value={published ? 'false' : 'true'} />
          <Button type="submit" disabled={publishPending} size="sm">
            {published ? 'Unpublish' : 'Publish website'}
          </Button>
        </form>
      </div>
    </section>
  );
}
