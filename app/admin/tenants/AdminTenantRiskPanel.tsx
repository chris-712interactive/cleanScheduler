'use client';

import { useActionState } from 'react';
import { Button } from '@/components/ui/Button';
import { useFeedbackToast } from '@/components/ui/FeedbackToast';
import { StatusPill } from '@/components/ui/StatusPill';
import {
  clearTenantHighRiskAction,
  enforceConnectAccountAction,
  runFraudPlaybookAction,
  setTenantHighRiskAction,
  type FraudPhase2FormState,
} from '@/lib/admin/fraudPhase2Actions';
import {
  freezeTenantConnectChargesAction,
  suspendTenantAccessAction,
  unfreezeTenantConnectChargesAction,
  unsuspendTenantAccessAction,
  type AdminTenantRiskFormState,
} from '@/lib/admin/tenantRiskActions';
import {
  blockSignupEmailAction,
  unblockSignupEmailAction,
  type SignupEmailBlockFormState,
} from '@/lib/admin/signupEmailBlockActions';
import styles from './tenants.module.scss';

export interface AdminTenantRiskPanelProps {
  tenantId: string;
  tenantSlug: string;
  ownerEmail: string | null;
  ownerEmailBlocked: boolean;
  adminAccessSuspendedAt: string | null;
  adminAccessSuspendedReason: string | null;
  connectChargesFrozenAt: string | null;
  connectChargesFrozenReason: string | null;
  stripeConnectStatus: string;
  stripeConnectAccountId: string | null;
  chargesEnabled: boolean | null;
  payoutsEnabled: boolean | null;
  recentDisputeCount: number;
  recentVelocityBlockCount: number;
  phase2Ready: boolean;
  fraudHighRiskAt: string | null;
  fraudHighRiskReason: string | null;
  connectEnforcementStatus: 'none' | 'restricted' | 'rejected';
  connectEnforcementAt: string | null;
  connectEnforcementError: string | null;
  openSignalScore: number | null;
}

const initialState: AdminTenantRiskFormState = {};
const emailBlockInitial: SignupEmailBlockFormState = {};
const phase2Initial: FraudPhase2FormState = {};

export function AdminTenantRiskPanel(props: AdminTenantRiskPanelProps) {
  const [suspendState, suspendAction, suspendPending] = useActionState(
    suspendTenantAccessAction,
    initialState,
  );
  const [unsuspendState, unsuspendAction, unsuspendPending] = useActionState(
    unsuspendTenantAccessAction,
    initialState,
  );
  const [freezeState, freezeAction, freezePending] = useActionState(
    freezeTenantConnectChargesAction,
    initialState,
  );
  const [unfreezeState, unfreezeAction, unfreezePending] = useActionState(
    unfreezeTenantConnectChargesAction,
    initialState,
  );
  const [blockEmailState, blockEmailAction, blockEmailPending] = useActionState(
    blockSignupEmailAction,
    emailBlockInitial,
  );
  const [unblockEmailState, unblockEmailAction, unblockEmailPending] = useActionState(
    unblockSignupEmailAction,
    emailBlockInitial,
  );
  const [highRiskState, highRiskAction, highRiskPending] = useActionState(
    setTenantHighRiskAction,
    phase2Initial,
  );
  const [clearHighRiskState, clearHighRiskAction, clearHighRiskPending] = useActionState(
    clearTenantHighRiskAction,
    phase2Initial,
  );
  const [playbookState, playbookAction, playbookPending] = useActionState(
    runFraudPlaybookAction,
    phase2Initial,
  );
  const [enforceState, enforceAction, enforcePending] = useActionState(
    enforceConnectAccountAction,
    phase2Initial,
  );
  useFeedbackToast([
    { error: suspendState.error, pending: suspendPending },
    { error: unsuspendState.error, pending: unsuspendPending },
    { error: freezeState.error, pending: freezePending },
    { error: unfreezeState.error, pending: unfreezePending },
    { error: blockEmailState.error, pending: blockEmailPending },
    { error: unblockEmailState.error, pending: unblockEmailPending },
    { error: highRiskState.error, pending: highRiskPending },
    { error: clearHighRiskState.error, pending: clearHighRiskPending },
    { error: playbookState.error, pending: playbookPending },
    { error: enforceState.error, pending: enforcePending },
  ]);

  const accessSuspended = Boolean(props.adminAccessSuspendedAt);
  const connectFrozen = Boolean(props.connectChargesFrozenAt);
  const highRisk = Boolean(props.fraudHighRiskAt);
  const ownerEmail = props.ownerEmail?.trim() || null;

  return (
    <div className={styles.riskPanel}>
      <div className={styles.riskStatusRow}>
        <div>
          <p className={styles.riskLabel}>Portal access</p>
          <StatusPill tone={accessSuspended ? 'danger' : 'success'}>
            {accessSuspended ? 'Suspended' : 'Open'}
          </StatusPill>
          {accessSuspended && props.adminAccessSuspendedReason ? (
            <p className={styles.hint}>{props.adminAccessSuspendedReason}</p>
          ) : null}
          {accessSuspended && props.adminAccessSuspendedAt ? (
            <p className={styles.hintMuted}>
              Since {new Date(props.adminAccessSuspendedAt).toLocaleString()}
            </p>
          ) : null}
        </div>
        <div>
          <p className={styles.riskLabel}>Connect charges</p>
          <StatusPill tone={connectFrozen ? 'danger' : 'success'}>
            {connectFrozen ? 'Frozen' : 'Allowed'}
          </StatusPill>
          {connectFrozen && props.connectChargesFrozenReason ? (
            <p className={styles.hint}>{props.connectChargesFrozenReason}</p>
          ) : null}
          {connectFrozen && props.connectChargesFrozenAt ? (
            <p className={styles.hintMuted}>
              Since {new Date(props.connectChargesFrozenAt).toLocaleString()}
            </p>
          ) : null}
        </div>
        <div>
          <p className={styles.riskLabel}>High risk</p>
          <StatusPill tone={highRisk ? 'danger' : 'success'}>
            {highRisk ? 'Tighter velocity' : 'Standard'}
          </StatusPill>
          {highRisk && props.fraudHighRiskReason ? (
            <p className={styles.hint}>{props.fraudHighRiskReason}</p>
          ) : null}
          {props.phase2Ready && props.openSignalScore != null ? (
            <p className={styles.hintMuted}>Open signal score {props.openSignalScore}</p>
          ) : null}
        </div>
        <div>
          <p className={styles.riskLabel}>Owner signup email</p>
          <StatusPill tone={props.ownerEmailBlocked ? 'danger' : 'success'}>
            {props.ownerEmailBlocked ? 'Blocked' : 'Allowed'}
          </StatusPill>
          {ownerEmail ? <p className={styles.hintMuted}>{ownerEmail}</p> : null}
          <p className={styles.hintMuted}>Survives tenant purge</p>
        </div>
      </div>

      <dl className={styles.riskMetaList}>
        <div>
          <dt>Connect account</dt>
          <dd className={styles.monoId}>{props.stripeConnectAccountId ?? '—'}</dd>
        </div>
        <div>
          <dt>Stripe Connect status</dt>
          <dd>{props.stripeConnectStatus}</dd>
        </div>
        <div>
          <dt>Charges enabled</dt>
          <dd>{props.chargesEnabled == null ? '—' : props.chargesEnabled ? 'Yes' : 'No'}</dd>
        </div>
        <div>
          <dt>Payouts enabled</dt>
          <dd>{props.payoutsEnabled == null ? '—' : props.payoutsEnabled ? 'Yes' : 'No'}</dd>
        </div>
        <div>
          <dt>Stripe enforcement</dt>
          <dd>
            {props.connectEnforcementStatus === 'none' ? 'None' : props.connectEnforcementStatus}
          </dd>
        </div>
        <div>
          <dt>Disputes (30d)</dt>
          <dd>{props.recentDisputeCount}</dd>
        </div>
        <div>
          <dt>Velocity blocks (7d)</dt>
          <dd>{props.recentVelocityBlockCount}</dd>
        </div>
      </dl>

      <div className={styles.riskActions}>
        {accessSuspended ? (
          <form action={unsuspendAction}>
            <input type="hidden" name="tenant_id" value={props.tenantId} />
            <input type="hidden" name="tenant_slug" value={props.tenantSlug} />
            <Button type="submit" variant="secondary" disabled={unsuspendPending}>
              {unsuspendPending ? 'Restoring…' : 'Restore portal access'}
            </Button>
          </form>
        ) : (
          <form action={suspendAction} className={styles.riskForm}>
            <input type="hidden" name="tenant_id" value={props.tenantId} />
            <input type="hidden" name="tenant_slug" value={props.tenantSlug} />
            <label className={styles.riskReasonLabel} htmlFor="suspend-reason">
              Suspend reason
            </label>
            <input
              id="suspend-reason"
              name="reason"
              className={styles.riskReasonInput}
              placeholder="e.g. Suspected stolen-card Connect abuse"
              maxLength={500}
            />
            <Button type="submit" variant="danger" disabled={suspendPending}>
              {suspendPending ? 'Suspending…' : 'Suspend portal access'}
            </Button>
          </form>
        )}

        {connectFrozen ? (
          <form action={unfreezeAction}>
            <input type="hidden" name="tenant_id" value={props.tenantId} />
            <input type="hidden" name="tenant_slug" value={props.tenantSlug} />
            <Button type="submit" variant="secondary" disabled={unfreezePending}>
              {unfreezePending ? 'Unfreezing…' : 'Unfreeze Connect charges'}
            </Button>
          </form>
        ) : (
          <form action={freezeAction} className={styles.riskForm}>
            <input type="hidden" name="tenant_id" value={props.tenantId} />
            <input type="hidden" name="tenant_slug" value={props.tenantSlug} />
            <label className={styles.riskReasonLabel} htmlFor="freeze-reason">
              Freeze reason
            </label>
            <input
              id="freeze-reason"
              name="reason"
              className={styles.riskReasonInput}
              placeholder="e.g. Velocity burst / dispute spike"
              maxLength={500}
            />
            <Button type="submit" variant="danger" disabled={freezePending}>
              {freezePending ? 'Freezing…' : 'Freeze Connect charges'}
            </Button>
          </form>
        )}

        {ownerEmail ? (
          props.ownerEmailBlocked ? (
            <form action={unblockEmailAction}>
              <input type="hidden" name="return_path" value={`/tenants/${props.tenantSlug}`} />
              <input type="hidden" name="email" value={ownerEmail} />
              <Button type="submit" variant="secondary" disabled={unblockEmailPending}>
                {unblockEmailPending ? 'Unblocking…' : 'Unblock owner email for signup'}
              </Button>
            </form>
          ) : (
            <form action={blockEmailAction} className={styles.riskForm}>
              <input type="hidden" name="return_path" value={`/tenants/${props.tenantSlug}`} />
              <input type="hidden" name="email" value={ownerEmail} />
              <input type="hidden" name="tenant_id" value={props.tenantId} />
              <input type="hidden" name="tenant_slug" value={props.tenantSlug} />
              <input type="hidden" name="source" value="admin_tenant" />
              <label className={styles.riskReasonLabel} htmlFor="block-owner-reason">
                Block owner email from future signups
              </label>
              <input
                id="block-owner-reason"
                name="reason"
                className={styles.riskReasonInput}
                placeholder="e.g. Fraud — ban before purge"
                maxLength={500}
              />
              <Button type="submit" variant="danger" disabled={blockEmailPending}>
                {blockEmailPending ? 'Blocking…' : 'Block owner email'}
              </Button>
            </form>
          )
        ) : (
          <p className={styles.hintMuted}>
            No owner email on file — add a block under Fraud → Signup email blocks.
          </p>
        )}
        {props.phase2Ready ? (
          <>
            {highRisk ? (
              <form action={clearHighRiskAction}>
                <input type="hidden" name="tenant_id" value={props.tenantId} />
                <input type="hidden" name="tenant_slug" value={props.tenantSlug} />
                <Button type="submit" variant="secondary" disabled={clearHighRiskPending}>
                  {clearHighRiskPending ? 'Clearing…' : 'Clear high-risk flag'}
                </Button>
              </form>
            ) : (
              <form action={highRiskAction} className={styles.riskForm}>
                <input type="hidden" name="tenant_id" value={props.tenantId} />
                <input type="hidden" name="tenant_slug" value={props.tenantSlug} />
                <label className={styles.riskReasonLabel} htmlFor="high-risk-reason">
                  High-risk reason
                </label>
                <input
                  id="high-risk-reason"
                  name="reason"
                  className={styles.riskReasonInput}
                  placeholder="e.g. Dispute spike on a new account"
                  maxLength={500}
                />
                <Button type="submit" variant="danger" disabled={highRiskPending}>
                  {highRiskPending ? 'Saving…' : 'Mark high risk'}
                </Button>
              </form>
            )}
            <form action={playbookAction} className={styles.riskForm}>
              <input type="hidden" name="tenant_id" value={props.tenantId} />
              <input type="hidden" name="tenant_slug" value={props.tenantSlug} />
              <label className={styles.riskReasonLabel} htmlFor="playbook-reason">
                Incident playbook
              </label>
              <input
                id="playbook-reason"
                name="reason"
                className={styles.riskReasonInput}
                placeholder="What happened"
                maxLength={500}
                required
              />
              <label className={styles.riskReasonLabel} htmlFor="playbook-stripe">
                Stripe action
              </label>
              <select
                id="playbook-stripe"
                name="stripe_action"
                className={styles.riskReasonInput}
                defaultValue="none"
              >
                <option value="none">Local controls only</option>
                <option value="restrict">Restrict Express payouts</option>
                <option value="reject">Reject Express account</option>
              </select>
              <label className={styles.hint}>
                <input type="checkbox" name="block_owner_email" value="yes" /> Block owner email
                from future signups
              </label>
              <label className={styles.hint}>
                <input type="checkbox" name="confirm" value="yes" /> I confirm this playbook
              </label>
              <Button type="submit" variant="danger" disabled={playbookPending}>
                {playbookPending ? 'Running…' : 'Run incident playbook'}
              </Button>
              <p className={styles.hintMuted}>
                Sets high risk, suspends portal access, and freezes Connect charges. Stripe is
                skipped when outbound calls are suppressed.
              </p>
            </form>
            <form action={enforceAction} className={styles.riskForm}>
              <input type="hidden" name="tenant_id" value={props.tenantId} />
              <input type="hidden" name="tenant_slug" value={props.tenantSlug} />
              <label className={styles.riskReasonLabel} htmlFor="enforce-reason">
                Stripe enforcement only
              </label>
              <input
                id="enforce-reason"
                name="reason"
                className={styles.riskReasonInput}
                placeholder="Why Stripe should restrict or reject"
                maxLength={500}
              />
              <select
                name="stripe_action"
                className={styles.riskReasonInput}
                defaultValue="restrict"
              >
                <option value="restrict">Restrict Express payouts</option>
                <option value="reject">Reject Express account</option>
              </select>
              <label className={styles.hint}>
                <input type="checkbox" name="confirm" value="yes" /> I confirm this Stripe
                enforcement
              </label>
              <Button type="submit" variant="danger" disabled={enforcePending}>
                {enforcePending ? 'Sending…' : 'Freeze charges and enforce'}
              </Button>
              {props.connectEnforcementError ? (
                <p className={styles.hint}>{props.connectEnforcementError}</p>
              ) : null}
              {props.connectEnforcementAt ? (
                <p className={styles.hintMuted}>
                  Last enforcement {new Date(props.connectEnforcementAt).toLocaleString()}
                </p>
              ) : null}
            </form>
          </>
        ) : (
          <p className={styles.hintMuted}>
            High-risk velocity, signals, and the incident playbook need migration 0161.
          </p>
        )}
      </div>
    </div>
  );
}
