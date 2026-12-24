import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { fetchAllCampaignAudienceRows } from '@/lib/campaigns/fetchAllCampaignAudienceRows';
import {
  defaultRebookingWindow,
  normalizeRebookingWindow,
  type RebookingWindow,
} from '@/lib/campaigns/rebookingAudience';
import {
  isCampaignAudiencePreset,
  type CampaignAudiencePreset,
  type CampaignAudienceSegment,
} from '@/lib/campaigns/types';

type AdminClient = SupabaseClient<Database>;

export interface ResolvedCampaignAudienceChoice {
  preset: CampaignAudiencePreset;
  segmentId: string | null;
  rebookingWindow: RebookingWindow;
}

export function parseAudienceChoice(
  raw: string,
):
  | { kind: 'preset'; preset: CampaignAudiencePreset }
  | { kind: 'segment'; segmentId: string }
  | null {
  const value = raw.trim();
  if (value.startsWith('segment:')) {
    const segmentId = value.slice('segment:'.length).trim();
    return segmentId ? { kind: 'segment', segmentId } : null;
  }
  if (isCampaignAudiencePreset(value)) {
    return { kind: 'preset', preset: value };
  }
  return null;
}

export function audienceChoiceValue(params: {
  preset: CampaignAudiencePreset;
  segmentId?: string | null;
}): string {
  return params.segmentId ? `segment:${params.segmentId}` : params.preset;
}

function mapSegmentRow(row: {
  id: string;
  name: string;
  audience_preset: string;
  rebooking_min_days: number;
  rebooking_max_days: number;
}): CampaignAudienceSegment | null {
  if (!isCampaignAudiencePreset(row.audience_preset)) return null;
  const window = normalizeRebookingWindow(row.rebooking_min_days, row.rebooking_max_days);
  return {
    id: row.id,
    name: row.name,
    audiencePreset: row.audience_preset,
    rebookingMinDays: window.minDays,
    rebookingMaxDays: window.maxDays,
  };
}

export async function listCampaignAudienceSegments(
  admin: AdminClient,
  tenantId: string,
): Promise<CampaignAudienceSegment[]> {
  const data = await fetchAllCampaignAudienceRows((from, to) =>
    admin
      .from('tenant_email_campaign_audience_segments')
      .select('id, name, audience_preset, rebooking_min_days, rebooking_max_days')
      .eq('tenant_id', tenantId)
      .order('id', { ascending: true })
      .range(from, to),
  );

  return data
    .flatMap((row) => {
      const mapped = mapSegmentRow(row);
      return mapped ? [mapped] : [];
    })
    .sort((left, right) => left.name.localeCompare(right.name));
}

export async function loadCampaignAudienceSegment(
  admin: AdminClient,
  tenantId: string,
  segmentId: string,
): Promise<CampaignAudienceSegment | null> {
  const { data, error } = await admin
    .from('tenant_email_campaign_audience_segments')
    .select('id, name, audience_preset, rebooking_min_days, rebooking_max_days')
    .eq('tenant_id', tenantId)
    .eq('id', segmentId)
    .maybeSingle();

  if (error) {
    throw new Error(error.message);
  }
  return data ? mapSegmentRow(data) : null;
}

export async function resolveCampaignAudienceChoice(params: {
  admin: AdminClient;
  tenantId: string;
  rawChoice: string;
}): Promise<ResolvedCampaignAudienceChoice | { error: string }> {
  const parsed = parseAudienceChoice(params.rawChoice);
  if (!parsed) return { error: 'Choose an audience.' };

  if (parsed.kind === 'preset') {
    return {
      preset: parsed.preset,
      segmentId: null,
      rebookingWindow: defaultRebookingWindow(),
    };
  }

  const segment = await loadCampaignAudienceSegment(
    params.admin,
    params.tenantId,
    parsed.segmentId,
  );
  if (!segment) return { error: 'That saved audience is not in this workspace.' };

  return {
    preset: segment.audiencePreset,
    segmentId: segment.id,
    rebookingWindow: {
      minDays: segment.rebookingMinDays,
      maxDays: segment.rebookingMaxDays,
    },
  };
}

export async function resolveAudienceForCampaignSend(params: {
  admin: AdminClient;
  tenantId: string;
  preset: CampaignAudiencePreset;
  segmentId: string | null;
}): Promise<{ preset: CampaignAudiencePreset; rebookingWindow: RebookingWindow }> {
  if (!params.segmentId) {
    return { preset: params.preset, rebookingWindow: defaultRebookingWindow() };
  }

  const segment = await loadCampaignAudienceSegment(
    params.admin,
    params.tenantId,
    params.segmentId,
  );
  if (!segment) {
    return { preset: params.preset, rebookingWindow: defaultRebookingWindow() };
  }

  return {
    preset: segment.audiencePreset,
    rebookingWindow: {
      minDays: segment.rebookingMinDays,
      maxDays: segment.rebookingMaxDays,
    },
  };
}
