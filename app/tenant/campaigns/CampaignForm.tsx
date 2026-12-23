'use client';

import { useActionState, useCallback, useRef, useState } from 'react';
import { useFeedbackToast } from '@/components/ui/FeedbackToast';
import { audienceChoiceValue } from '@/lib/campaigns/campaignAudience';
import { CAMPAIGN_AUDIENCE_PRESET_LABEL } from '@/lib/campaigns/campaignDisplay';
import { getCampaignTemplateDefinition } from '@/lib/campaigns/campaignTemplateCatalog';
import { CAMPAIGN_PREVIEW_MERGE_CONTEXT } from '@/lib/campaigns/campaignMergeTags';
import { REBOOKING_WINDOW_LABEL, rebookingWindowLabel } from '@/lib/campaigns/rebookingAudience';
import type {
  CampaignAudiencePreset,
  CampaignAudienceSegment,
  CampaignTemplateKey,
} from '@/lib/campaigns/types';
import type { CampaignPreviewBranding } from '@/lib/email/campaignEmailBody';
import {
  createAndSendCampaignAction,
  saveCampaignAudienceSegmentAction,
  saveCampaignDraftAction,
  scheduleCampaignAction,
  updateCampaignDraftAction,
  type CampaignActionState,
} from './campaignActions';
import { CampaignComposeLayout } from './CampaignComposeLayout';
import { CampaignEmailPreview } from './CampaignEmailPreview';
import { CampaignMergeTagBar } from './CampaignMergeTagBar';
import { CampaignRichTextEditor } from './CampaignRichTextEditor';
import { CampaignTemplateTiles } from './CampaignTemplateTiles';
import styles from './campaigns.module.scss';

const initial: CampaignActionState = {};

const AUDIENCE_PRESETS = Object.keys(CAMPAIGN_AUDIENCE_PRESET_LABEL) as CampaignAudiencePreset[];

export interface CampaignFormInitial {
  name: string;
  subject: string;
  templateKey: CampaignTemplateKey;
  bodyText: string;
  bodyHtml: string;
  audiencePreset: CampaignAudiencePreset;
  audienceSegmentId?: string | null;
}

export function CampaignForm({
  tenantSlug,
  audienceCounts,
  savedSegments = [],
  previewBranding,
  readOnly = false,
  campaignId,
  initialValues,
  timeZone,
  scheduledLocal = '',
}: {
  tenantSlug: string;
  audienceCounts: Record<CampaignAudiencePreset, number>;
  savedSegments?: CampaignAudienceSegment[];
  previewBranding: CampaignPreviewBranding;
  readOnly?: boolean;
  campaignId?: string;
  initialValues?: CampaignFormInitial;
  timeZone: string;
  scheduledLocal?: string;
}) {
  const [sendState, sendAction, sendPending] = useActionState(createAndSendCampaignAction, initial);
  const [draftState, draftAction, draftPending] = useActionState(
    campaignId ? updateCampaignDraftAction : saveCampaignDraftAction,
    initial,
  );
  const [scheduleState, scheduleAction, schedulePending] = useActionState(
    scheduleCampaignAction,
    initial,
  );
  const [segmentState, segmentAction, segmentPending] = useActionState(
    saveCampaignAudienceSegmentAction,
    initial,
  );
  const busy = sendPending || draftPending || schedulePending || segmentPending;
  useFeedbackToast([
    { error: sendState.error, pending: sendPending },
    { error: draftState.error, pending: draftPending },
    { error: scheduleState.error, pending: schedulePending },
    { error: segmentState.error, success: segmentState.success, pending: segmentPending },
  ]);

  const startingTemplate = getCampaignTemplateDefinition(initialValues?.templateKey ?? 'promo');

  const subjectRef = useRef<HTMLInputElement>(null);
  const [templateKey, setTemplateKey] = useState<CampaignTemplateKey>(
    initialValues?.templateKey ?? 'promo',
  );
  const [subject, setSubject] = useState(initialValues?.subject ?? startingTemplate.defaultSubject);
  const [bodyHtml, setBodyHtml] = useState(() => {
    if (initialValues?.bodyHtml) return initialValues.bodyHtml;
    if (initialValues?.bodyText) {
      return `<p>${initialValues.bodyText.replace(/\n/g, '<br />')}</p>`;
    }
    return startingTemplate.defaultBodyHtml;
  });
  const [bodyText, setBodyText] = useState(initialValues?.bodyText ?? '');
  const [contentTouched, setContentTouched] = useState(
    Boolean(initialValues?.bodyHtml || initialValues?.bodyText),
  );
  const [editorKey, setEditorKey] = useState(0);
  const [audienceChoice, setAudienceChoice] = useState(
    audienceChoiceValue({
      preset: initialValues?.audiencePreset ?? 'all_marketable',
      segmentId: initialValues?.audienceSegmentId,
    }),
  );

  const selectedSegment = savedSegments.find(
    (segment) => audienceChoice === `segment:${segment.id}`,
  );
  const selectedPreset =
    selectedSegment?.audiencePreset ?? (audienceChoice as CampaignAudiencePreset);
  const rebookingHint =
    selectedPreset === 'rebooking'
      ? selectedSegment
        ? rebookingWindowLabel({
            minDays: selectedSegment.rebookingMinDays,
            maxDays: selectedSegment.rebookingMaxDays,
          })
        : REBOOKING_WINDOW_LABEL
      : null;

  const handleTemplateChange = useCallback(
    (key: CampaignTemplateKey) => {
      setTemplateKey(key);
      if (contentTouched) return;
      const template = getCampaignTemplateDefinition(key);
      setSubject(template.defaultSubject);
      setBodyHtml(template.defaultBodyHtml);
      setBodyText('');
      setEditorKey((current) => current + 1);
    },
    [contentTouched],
  );

  const handleBodyChange = useCallback((html: string, plainText: string) => {
    setContentTouched(true);
    setBodyHtml(html);
    setBodyText(plainText);
  }, []);

  const insertSubjectToken = useCallback((token: string) => {
    const input = subjectRef.current;
    if (!input) return;
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? input.value.length;
    const next = `${input.value.slice(0, start)}${token}${input.value.slice(end)}`;
    setSubject(next);
    requestAnimationFrame(() => {
      input.focus();
      const cursor = start + token.length;
      input.setSelectionRange(cursor, cursor);
    });
  }, []);

  const previewMergeContext = {
    ...CAMPAIGN_PREVIEW_MERGE_CONTEXT,
    tenant_name: previewBranding.tenantName,
    portal_url: previewBranding.portalUrl,
  };

  return (
    <CampaignComposeLayout
      form={
        <>
          <form className={styles.sectionCard}>
            <input type="hidden" name="tenant_slug" value={tenantSlug} />
            {campaignId ? <input type="hidden" name="campaign_id" value={campaignId} /> : null}

            <div className={styles.composeSetupRow}>
              <div className={styles.composeSetupField}>
                <label className={styles.label} htmlFor="campaign_name">
                  Campaign name
                </label>
                <input
                  id="campaign_name"
                  name="name"
                  className={styles.input}
                  required
                  disabled={readOnly}
                  defaultValue={initialValues?.name}
                  placeholder="Spring promo — March"
                />
              </div>
              <div className={styles.composeSetupField}>
                <label className={styles.label} htmlFor="campaign_audience">
                  Audience
                </label>
                <select
                  id="campaign_audience"
                  name="audience_choice"
                  className={styles.select}
                  value={audienceChoice}
                  disabled={readOnly}
                  onChange={(event) => setAudienceChoice(event.target.value)}
                >
                  {AUDIENCE_PRESETS.map((preset) => (
                    <option key={preset} value={preset}>
                      {CAMPAIGN_AUDIENCE_PRESET_LABEL[preset]} ({audienceCounts[preset] ?? 0})
                    </option>
                  ))}
                  {savedSegments.length > 0 ? (
                    <optgroup label="Saved audiences">
                      {savedSegments.map((segment) => (
                        <option key={segment.id} value={`segment:${segment.id}`}>
                          {segment.name} — {CAMPAIGN_AUDIENCE_PRESET_LABEL[segment.audiencePreset]}{' '}
                          ({audienceCounts[segment.audiencePreset] ?? 0})
                        </option>
                      ))}
                    </optgroup>
                  ) : null}
                </select>
                {rebookingHint ? (
                  <p className={styles.fieldHint}>
                    One-time clients whose only service visit was {rebookingHint} ago, with no later
                    booking.
                  </p>
                ) : null}
                {!readOnly ? (
                  <div className={styles.saveAudienceRow}>
                    <label className={styles.label} htmlFor="campaign_segment_name">
                      Save this audience
                    </label>
                    <div className={styles.saveAudienceControls}>
                      <input
                        id="campaign_segment_name"
                        name="segment_name"
                        className={styles.input}
                        maxLength={80}
                        placeholder="Spring rebooking"
                        disabled={busy}
                        form="save-audience-segment"
                      />
                      <button
                        type="submit"
                        className={styles.secondaryButton}
                        form="save-audience-segment"
                        disabled={busy}
                      >
                        {segmentPending ? 'Saving…' : 'Save audience'}
                      </button>
                    </div>
                    <p className={styles.fieldHint}>
                      Saved audiences stay available for later campaigns in this workspace.
                    </p>
                  </div>
                ) : null}
              </div>
            </div>

            <div className={styles.emailComposeBlock}>
              <h2 className={styles.emailComposeTitle}>Email</h2>

              {readOnly ? (
                <p className={styles.fieldHint}>
                  Layout: {getCampaignTemplateDefinition(templateKey).accentLabel}
                </p>
              ) : (
                <CampaignTemplateTiles
                  value={templateKey}
                  branding={previewBranding}
                  disabled={readOnly}
                  onChange={handleTemplateChange}
                />
              )}

              <label className={styles.label} htmlFor="campaign_subject">
                Subject line
              </label>
              {!readOnly ? <CampaignMergeTagBar onInsert={insertSubjectToken} /> : null}
              <input
                ref={subjectRef}
                id="campaign_subject"
                name="subject"
                className={styles.input}
                required
                disabled={readOnly}
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
              />

              <label className={styles.label} htmlFor="campaign_message">
                Message
              </label>
              {readOnly ? (
                <div
                  className={styles.readOnlyMessage}
                  dangerouslySetInnerHTML={{ __html: bodyHtml || bodyText }}
                />
              ) : (
                <CampaignRichTextEditor
                  key={editorKey}
                  initialHtml={bodyHtml}
                  disabled={readOnly}
                  onChange={handleBodyChange}
                />
              )}
            </div>

            {!readOnly ? (
              <>
                <div className={styles.composeSetupField}>
                  <label className={styles.label} htmlFor="campaign_scheduled_at">
                    Schedule send
                  </label>
                  <input
                    id="campaign_scheduled_at"
                    name="scheduled_at"
                    className={styles.input}
                    type="datetime-local"
                    defaultValue={scheduledLocal}
                    disabled={busy}
                  />
                  <p className={styles.fieldHint}>
                    Workspace time ({timeZone}). Leave blank to send now or save a draft.
                  </p>
                </div>
                <div className={styles.formActions}>
                  <button
                    type="submit"
                    className={styles.secondaryButton}
                    formAction={draftAction}
                    disabled={busy}
                  >
                    {draftPending ? 'Saving…' : campaignId ? 'Save changes' : 'Save draft'}
                  </button>
                  <button
                    type="submit"
                    className={styles.secondaryButton}
                    formAction={scheduleAction}
                    disabled={busy}
                  >
                    {schedulePending ? 'Scheduling…' : 'Schedule'}
                  </button>
                  <button
                    type="submit"
                    className={styles.primaryButton}
                    formAction={sendAction}
                    disabled={busy}
                  >
                    {sendPending ? 'Sending…' : 'Send now'}
                  </button>
                </div>
              </>
            ) : null}
          </form>
          {!readOnly ? (
            <form id="save-audience-segment" action={segmentAction}>
              <input type="hidden" name="tenant_slug" value={tenantSlug} />
              <input type="hidden" name="audience_choice" value={audienceChoice} />
            </form>
          ) : null}
        </>
      }
      preview={
        <CampaignEmailPreview
          subject={subject}
          bodyText={bodyText}
          bodyHtml={bodyHtml}
          templateKey={templateKey}
          branding={previewBranding}
          mergeContext={previewMergeContext}
        />
      }
    />
  );
}
