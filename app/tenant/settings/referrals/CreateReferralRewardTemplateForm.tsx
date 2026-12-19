'use client';

import { useEffect, useRef, useState } from 'react';
import { useActionState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/Button';
import { useFeedbackToast } from '@/components/ui/FeedbackToast';
import type { PromotionListEntry } from '@/lib/promotions/promotionTypes';
import {
  createReferralRewardTemplateAction,
  type ReferralRewardTemplateActionState,
} from './actions';
import styles from './referrals-settings.module.scss';

const initialState: ReferralRewardTemplateActionState = {};

export function CreateReferralRewardTemplateForm({
  tenantSlug,
  canEdit,
  onCreated,
}: {
  tenantSlug: string;
  canEdit: boolean;
  onCreated: (promotion: PromotionListEntry) => void;
}) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const handledPromotionId = useRef<string | null>(null);
  const [promotionType, setPromotionType] = useState('account_credit');
  const [usageType, setUsageType] = useState('single_use_per_customer');
  const [state, formAction, pending] = useActionState(
    createReferralRewardTemplateAction,
    initialState,
  );
  useFeedbackToast({
    error: state.error,
    success: state.success,
    successMessage: 'Reward template created and selected.',
    pending,
  });

  useEffect(() => {
    if (!state.success || !state.promotionId || !state.promotion) return;
    if (handledPromotionId.current === state.promotionId) return;
    handledPromotionId.current = state.promotionId;
    onCreated(state.promotion);
    formRef.current?.reset();
    setPromotionType('account_credit');
    setUsageType('single_use_per_customer');
    router.refresh();
  }, [state.success, state.promotionId, state.promotion, onCreated, router]);

  if (!canEdit) return null;

  return (
    <section className={styles.section}>
      <h2 className={styles.sectionTitle}>Create a reward template</h2>
      <p className={styles.hint}>
        Add a new promotion here, then save the referral program without leaving this page. The new
        template is selected automatically.
      </p>
      <form ref={formRef} action={formAction} className={styles.stack}>
        <input type="hidden" name="tenant_slug" value={tenantSlug} />
        <div className={styles.formGrid}>
          <label className={styles.label} htmlFor="referral_reward_name">
            Name
            <input
              id="referral_reward_name"
              name="name"
              className={styles.input}
              required
              placeholder="Referral $25 credit"
            />
          </label>

          <label className={styles.label} htmlFor="referral_reward_code">
            Code
            <input
              id="referral_reward_code"
              name="code"
              className={styles.input}
              required
              placeholder="REFER25"
              autoComplete="off"
              spellCheck={false}
            />
          </label>

          <label className={styles.label} htmlFor="referral_reward_promotion_type">
            Reward type
            <select
              id="referral_reward_promotion_type"
              name="promotion_type"
              className={styles.select}
              value={promotionType}
              onChange={(e) => setPromotionType(e.target.value)}
            >
              <option value="account_credit">Account credit (wallet)</option>
              <option value="fixed_cents">Fixed amount off quote</option>
              <option value="percent">Percent off quote</option>
            </select>
          </label>

          <label className={styles.label} htmlFor="referral_reward_usage_type">
            Usage
            <select
              id="referral_reward_usage_type"
              name="usage_type"
              className={styles.select}
              value={usageType}
              onChange={(e) => setUsageType(e.target.value)}
            >
              <option value="single_use_per_customer">One-time per customer</option>
              <option value="single_use">One-time (single use total)</option>
              <option value="ongoing">Ongoing (reusable)</option>
              <option value="limited">Limited total redemptions</option>
            </select>
          </label>

          {promotionType === 'percent' ? (
            <label className={styles.label} htmlFor="referral_reward_percent_value">
              Percent off
              <input
                id="referral_reward_percent_value"
                name="percent_value"
                className={styles.input}
                inputMode="decimal"
                placeholder="10"
              />
            </label>
          ) : (
            <label className={styles.label} htmlFor="referral_reward_dollar_value">
              {promotionType === 'account_credit' ? 'Credit amount ($)' : 'Discount amount ($)'}
              <input
                id="referral_reward_dollar_value"
                name="dollar_value"
                className={styles.input}
                inputMode="decimal"
                defaultValue="25.00"
                placeholder="25.00"
              />
            </label>
          )}

          {usageType === 'limited' ? (
            <label className={styles.label} htmlFor="referral_reward_max_redemptions">
              Max total redemptions
              <input
                id="referral_reward_max_redemptions"
                name="max_redemptions"
                className={styles.input}
                inputMode="numeric"
                placeholder="100"
              />
            </label>
          ) : null}

          <label className={styles.label} htmlFor="referral_reward_max_per_customer">
            Max uses per customer
            <input
              id="referral_reward_max_per_customer"
              name="max_redemptions_per_customer"
              className={styles.input}
              inputMode="numeric"
              defaultValue="1"
            />
          </label>

          <div className={`${styles.checkboxRow} ${styles.formGridFull}`}>
            <input
              id="referral_reward_is_active"
              name="is_active"
              type="checkbox"
              defaultChecked
              value="on"
            />
            <label htmlFor="referral_reward_is_active">Active</label>
          </div>
        </div>

        {state.error ? (
          <p className={styles.bannerError} role="alert">
            {state.error}
          </p>
        ) : null}
        {state.success ? (
          <p className={styles.bannerSuccess} role="status">
            Reward template created and selected.
          </p>
        ) : null}

        <Button type="submit" disabled={pending}>
          Create reward template
        </Button>
      </form>
    </section>
  );
}
