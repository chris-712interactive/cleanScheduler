const COPY_SUFFIX = ' (copy)';
const MAX_CAMPAIGN_NAME = 120;

export function duplicateCampaignName(name: string): string {
  const trimmed = name.trim() || 'Campaign';
  if (trimmed.length + COPY_SUFFIX.length <= MAX_CAMPAIGN_NAME) {
    return `${trimmed}${COPY_SUFFIX}`;
  }
  return `${trimmed.slice(0, MAX_CAMPAIGN_NAME - COPY_SUFFIX.length)}${COPY_SUFFIX}`;
}
