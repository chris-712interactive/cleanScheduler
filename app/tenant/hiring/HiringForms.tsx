'use client';

import { useActionState, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { useFeedbackToast } from '@/components/ui/FeedbackToast';
import {
  SHADOW_OUTCOME_LABEL,
  SHADOW_OUTCOMES,
  centsToPayInput,
  meetingTextLooksLikeStreetAddress,
} from '@/lib/hiring/shadowRecord';
import {
  addSlotAction,
  applicationAction,
  closeOpeningAction,
  createOpeningAction,
  emailApplyLinkAction,
  saveOpeningAction,
  saveShadowRecordAction,
  type HiringActionState,
} from './actions';
import styles from './hiring.module.scss';

const initial: HiringActionState = {};

function useHiringForm(
  action: (prev: HiringActionState, formData: FormData) => Promise<HiringActionState>,
) {
  const [state, formAction, pending] = useActionState(action, initial);
  useFeedbackToast({ error: state.error, success: state.success, pending });
  return { formAction, pending, state };
}

export function CreateOpeningForm() {
  const { formAction, pending } = useHiringForm(createOpeningAction);
  return (
    <form action={formAction} className={styles.form}>
      <label className={styles.field}>
        <span>Title</span>
        <input name="title" className={styles.input} required placeholder="Weekend cleaner" />
      </label>
      <label className={styles.field}>
        <span>Kind</span>
        <select name="kind" className={styles.select} defaultValue="field">
          <option value="field">Field — cleaner</option>
          <option value="office">Office</option>
        </select>
      </label>
      <p className={styles.note}>
        This company is the employer. Clean Scheduler does not place workers or take a placement
        fee.
      </p>
      <Button type="submit" disabled={pending}>
        {pending ? 'Creating…' : 'Create draft'}
      </Button>
    </form>
  );
}

export function OpeningEditor({
  opening,
}: {
  opening: {
    id: string;
    title: string;
    slug: string;
    kind: string;
    status: string;
    payText: string;
    scheduleText: string;
    areaText: string;
    interviewKind: string;
    confirmWindowMinutes: number;
    requireTransportation: boolean;
    requireAcceptsPay: boolean;
    requireAcceptsSchedule: boolean;
    requireBackgroundCheck: boolean;
    requireWorkAuthorized: boolean;
  };
}) {
  const { formAction, pending } = useHiringForm(saveOpeningAction);
  const lockedSlug = opening.status !== 'draft';
  return (
    <form action={formAction} className={styles.form}>
      <input type="hidden" name="opening_id" value={opening.id} />
      <div className={styles.editorGrid}>
        <label className={`${styles.field} ${styles.fieldWide}`}>
          <span>Title</span>
          <input name="title" className={styles.input} required defaultValue={opening.title} />
        </label>
        <label className={styles.field}>
          <span>Kind</span>
          <select name="kind" className={styles.select} defaultValue={opening.kind}>
            <option value="field">Field</option>
            <option value="office">Office</option>
          </select>
        </label>
        <label className={styles.field}>
          <span>Interview</span>
          <select
            name="interview_kind"
            className={styles.select}
            defaultValue={opening.interviewKind}
          >
            <option value="phone">Phone call</option>
            <option value="office">In the office</option>
            <option value="paid_shadow">Paid shadow</option>
          </select>
        </label>
        <label className={styles.field}>
          <span>Pay shown to applicants</span>
          <input
            name="pay_text"
            className={styles.input}
            defaultValue={opening.payText}
            placeholder="$18–$22/hour to start"
          />
        </label>
        <label className={styles.field}>
          <span>Days and hours</span>
          <input
            name="schedule_text"
            className={styles.input}
            defaultValue={opening.scheduleText}
            placeholder="Weekdays, 8:00–3:00"
          />
        </label>
        <label className={styles.field}>
          <span>City or area</span>
          <input
            name="area_text"
            className={styles.input}
            defaultValue={opening.areaText}
            placeholder="Palm Bay"
          />
        </label>
        <label className={styles.field}>
          <span>Minutes to confirm a time</span>
          <input
            name="confirm_window_minutes"
            type="number"
            min={30}
            max={1440}
            className={styles.input}
            defaultValue={opening.confirmWindowMinutes}
          />
          <span className={styles.note}>
            180 minutes is 3 hours. Between 30 minutes and 24 hours.
          </span>
        </label>
        <label className={`${styles.field} ${styles.fieldWide}`}>
          <span>Link name</span>
          <input
            name="slug"
            className={styles.input}
            defaultValue={opening.slug}
            readOnly={lockedSlug}
          />
          {lockedSlug ? (
            <span className={styles.note}>The link name stays put once the role is live.</span>
          ) : null}
        </label>
      </div>
      <fieldset className={styles.checks}>
        <legend>Questions</legend>
        <Check
          name="require_transportation"
          label="Reliable transportation"
          defaultChecked={opening.requireTransportation}
        />
        <Check
          name="require_accepts_pay"
          label="Accepts the posted pay"
          defaultChecked={opening.requireAcceptsPay}
        />
        <Check
          name="require_accepts_schedule"
          label="Can work the posted days"
          defaultChecked={opening.requireAcceptsSchedule}
        />
        <Check
          name="require_background_check_willing"
          label="Willing to do a background check"
          defaultChecked={opening.requireBackgroundCheck}
        />
        <Check
          name="require_work_authorized"
          label="Authorized to work in the United States"
          defaultChecked={opening.requireWorkAuthorized}
        />
        <p className={`${styles.note} ${styles.checkNote}`}>
          Age 18 or older is always asked. You cannot add your own screening questions.
        </p>
      </fieldset>
      <div className={styles.actions}>
        <Button type="submit" name="publish" value="0" variant="secondary" disabled={pending}>
          Save
        </Button>
        {opening.status !== 'open' ? (
          <Button type="submit" name="publish" value="1" disabled={pending}>
            {pending ? 'Saving…' : 'Open the link'}
          </Button>
        ) : (
          <Button type="submit" name="publish" value="1" disabled={pending}>
            Save and keep live
          </Button>
        )}
      </div>
    </form>
  );
}

function Check({
  name,
  label,
  defaultChecked,
}: {
  name: string;
  label: string;
  defaultChecked: boolean;
}) {
  return (
    <label className={styles.check}>
      <input type="checkbox" name={name} value="true" defaultChecked={defaultChecked} />
      <span>{label}</span>
    </label>
  );
}

export function CloseOpeningForm({ openingId }: { openingId: string }) {
  const { formAction, pending } = useHiringForm(closeOpeningAction);
  return (
    <form action={formAction}>
      <input type="hidden" name="opening_id" value={openingId} />
      <Button type="submit" variant="danger" disabled={pending}>
        Close opening
      </Button>
    </form>
  );
}

export function AddSlotForm({ openingId }: { openingId: string }) {
  const { formAction, pending } = useHiringForm(addSlotAction);
  return (
    <form action={formAction} className={styles.form}>
      <input type="hidden" name="opening_id" value={openingId} />
      <div className={styles.slotGrid}>
        <label className={styles.field}>
          <span>Date</span>
          <input name="slot_date" type="date" className={styles.input} required />
        </label>
        <label className={styles.field}>
          <span>Time</span>
          <input name="slot_time" type="time" className={styles.input} required />
        </label>
        <label className={styles.field}>
          <span>Minutes</span>
          <input
            name="duration_minutes"
            type="number"
            min={15}
            max={480}
            defaultValue={60}
            className={styles.input}
          />
        </label>
      </div>
      <label className={styles.field}>
        <span>Meeting place or link</span>
        <input
          name="meeting_text"
          className={styles.input}
          required
          placeholder="Shop address, phone, or Zoom link"
        />
        <span className={styles.note}>Do not put a customer address here.</span>
      </label>
      <Button type="submit" disabled={pending}>
        {pending ? 'Publishing…' : 'Publish slot'}
      </Button>
    </form>
  );
}

export function ApplyLinkBar({
  openingId,
  applyUrl,
  canEmail,
}: {
  openingId: string;
  applyUrl: string;
  canEmail: boolean;
}) {
  const [copied, setCopied] = useState(false);

  return (
    <div className={styles.panel}>
      <h2 className={styles.panelTitle}>Application link</h2>
      <div className={styles.panelBody}>
        <div className={styles.linkRow}>
          <p className={styles.linkBox}>{applyUrl}</p>
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              void navigator.clipboard.writeText(applyUrl).then(
                () => setCopied(true),
                () => setCopied(false),
              );
            }}
          >
            {copied ? 'Copied' : 'Copy'}
          </Button>
        </div>
        <p className={styles.note}>
          This page is not indexed. Paste the link into the job post you already use.
        </p>
        {canEmail ? <EmailApplyLinkForm openingId={openingId} /> : null}
      </div>
    </div>
  );
}

export function EmailApplyLinkForm({ openingId }: { openingId: string }) {
  const { formAction, pending } = useHiringForm(emailApplyLinkAction);
  return (
    <form action={formAction} className={styles.inlineForm}>
      <input type="hidden" name="opening_id" value={openingId} />
      <input
        name="email"
        type="email"
        required
        placeholder="Email the application link"
        className={styles.input}
      />
      <Button type="submit" variant="secondary" disabled={pending}>
        Send link
      </Button>
    </form>
  );
}

export function ApplicationButtons({
  openingId,
  applicationId,
  status,
  canHire,
}: {
  openingId: string;
  applicationId: string;
  status: string;
  canHire: boolean;
}) {
  const { formAction, pending } = useHiringForm(applicationAction);
  const button = (
    intent: string,
    label: string,
    variant: 'primary' | 'secondary' | 'danger' | 'ghost' = 'secondary',
  ) => (
    <Button
      type="submit"
      name="intent"
      value={intent}
      variant={variant}
      size="sm"
      disabled={pending}
    >
      {label}
    </Button>
  );
  const openApplication = status !== 'hired' && status !== 'withdrawn';
  return (
    <form action={formAction} className={styles.queueActions}>
      <input type="hidden" name="opening_id" value={openingId} />
      <input type="hidden" name="application_id" value={applicationId} />
      <div className={styles.queuePrimary}>
        {status === 'screened_out' ? button('override', 'Move forward') : null}
        {status === 'slot_offered' ? button('resend', 'Resend confirm') : null}
        {status === 'slot_offered' || status === 'confirmed'
          ? button('cancel', 'Cancel time')
          : null}
        {openApplication ? button('showed', 'Showed', 'primary') : null}
        {openApplication ? button('no_show', 'No-show') : null}
        {openApplication ? button('rejected', 'Not a fit') : null}
        {status === 'showed' && canHire ? button('hire', 'Hire', 'primary') : null}
      </div>
      {status !== 'withdrawn' ? button('delete', 'Delete data', 'danger') : null}
    </form>
  );
}

export function ShadowRecordForm({
  openingId,
  applicationId,
  slots,
  visits,
  members,
  shadow,
}: {
  openingId: string;
  applicationId: string;
  slots: { id: string; label: string }[];
  visits: { id: string; label: string }[];
  members: { userId: string; label: string }[];
  shadow: {
    slotId: string;
    visitId: string | null;
    accompaniedByUserId: string | null;
    meetingText: string;
    customerSite: boolean;
    attested: boolean;
    durationMinutes: number | null;
    payCents: number | null;
    outcome: string;
  } | null;
}) {
  const { formAction, pending } = useHiringForm(saveShadowRecordAction);
  const [meetingText, setMeetingText] = useState(shadow?.meetingText ?? '');
  const streetWarning = meetingTextLooksLikeStreetAddress(meetingText);
  if (slots.length === 0) {
    return <p className={styles.note}>Publish a paid-shadow time before recording a shadow.</p>;
  }
  return (
    <form action={formAction} className={styles.shadow}>
      <input type="hidden" name="opening_id" value={openingId} />
      <input type="hidden" name="application_id" value={applicationId} />
      <p className={styles.note}>
        Your company pays this time, carries the insurance, and does not send someone into a home
        alone before your own screening says it is okay. Clean Scheduler keeps the record. It is not
        the employer. Shadow pay is not added to payroll.
      </p>
      <div className={styles.shadowGrid}>
        <label className={styles.field}>
          <span>Paid-shadow time</span>
          <select
            name="slot_id"
            className={styles.select}
            defaultValue={shadow?.slotId ?? slots[0]?.id ?? ''}
            required
          >
            {slots.map((slot) => (
              <option key={slot.id} value={slot.id}>
                {slot.label}
              </option>
            ))}
          </select>
        </label>
        <label className={styles.field}>
          <span>Visit</span>
          <select name="visit_id" className={styles.select} defaultValue={shadow?.visitId ?? ''}>
            <option value="">No visit</option>
            {visits.map((visit) => (
              <option key={visit.id} value={visit.id}>
                {visit.label}
              </option>
            ))}
          </select>
        </label>
        <label className={styles.field}>
          <span>Accompanied by</span>
          <select
            name="accompanied_by_user_id"
            className={styles.select}
            defaultValue={shadow?.accompaniedByUserId ?? ''}
            required
          >
            <option value="">Choose a team member</option>
            {members.map((member) => (
              <option key={member.userId} value={member.userId}>
                {member.label}
              </option>
            ))}
          </select>
        </label>
        <label className={styles.field}>
          <span>Outcome</span>
          <select
            name="outcome"
            className={styles.select}
            defaultValue={shadow?.outcome ?? 'pending'}
          >
            {SHADOW_OUTCOMES.map((outcome) => (
              <option key={outcome} value={outcome}>
                {SHADOW_OUTCOME_LABEL[outcome]}
              </option>
            ))}
          </select>
        </label>
        <label className={styles.field}>
          <span>Agreed minutes</span>
          <input
            name="agreed_duration_minutes"
            type="number"
            min={15}
            max={480}
            className={styles.input}
            defaultValue={shadow?.durationMinutes ?? ''}
          />
        </label>
        <label className={styles.field}>
          <span>Agreed pay (dollars)</span>
          <input
            name="agreed_pay"
            inputMode="decimal"
            className={styles.input}
            defaultValue={centsToPayInput(shadow?.payCents ?? null)}
            placeholder="36.00"
          />
        </label>
      </div>
      <label className={styles.field}>
        <span>Meeting point</span>
        <input
          name="meeting_text"
          className={styles.input}
          value={meetingText}
          onChange={(event) => setMeetingText(event.target.value)}
          placeholder="Shop, or where you will meet them"
        />
        <span className={styles.note}>
          Type this yourself. The customer address is not copied here.
        </span>
        {streetWarning ? (
          <span className={styles.note}>
            This looks like a street address. It will be shown to the applicant after they confirm.
          </span>
        ) : null}
      </label>
      <div className={styles.checks}>
        <Check
          name="background_check_started"
          label="Background check started"
          defaultChecked={shadow?.attested ?? false}
        />
        <Check
          name="customer_site"
          label="This shadow is at a customer site"
          defaultChecked={shadow?.customerSite ?? false}
        />
      </div>
      <Button type="submit" size="sm" disabled={pending}>
        {pending ? 'Saving…' : 'Save shadow'}
      </Button>
    </form>
  );
}
