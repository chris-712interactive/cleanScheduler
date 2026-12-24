export type CampaignStatus = 'draft' | 'scheduled' | 'sending' | 'sent' | 'failed' | 'cancelled';

export type CampaignAudiencePreset =
  | 'all_marketable'
  | 'email_preferred'
  | 'residential'
  | 'portal_nudge'
  | 'open_balance'
  | 'rebooking';

export const CAMPAIGN_AUDIENCE_PRESETS: CampaignAudiencePreset[] = [
  'all_marketable',
  'email_preferred',
  'residential',
  'portal_nudge',
  'open_balance',
  'rebooking',
];

export function isCampaignAudiencePreset(value: string): value is CampaignAudiencePreset {
  return (CAMPAIGN_AUDIENCE_PRESETS as string[]).includes(value);
}

export interface CampaignAudienceSegment {
  id: string;
  name: string;
  audiencePreset: CampaignAudiencePreset;
  rebookingMinDays: number;
  rebookingMaxDays: number;
}

export type CampaignTemplateKey =
  'promo' | 'seasonal' | 're_engagement' | 'review_ask' | 'service_reminder';

export type CampaignRecipientStatus =
  'pending' | 'sent' | 'delivered' | 'failed' | 'bounced' | 'skipped';

export interface CampaignAudienceMember {
  customerId: string;
  email: string;
  firstName: string;
  lastName: string;
  fullName: string;
}
