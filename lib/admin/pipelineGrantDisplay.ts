export const PIPELINE_GRANTED_LABEL = 'Granted';

export function pipelineLeadShowsGranted(input: {
  adminGrantedAt: string | null | undefined;
}): boolean {
  return Boolean(input.adminGrantedAt);
}

export function pipelineLeadStageLabel(input: {
  stage: string;
  stageLabel: string;
  adminGrantedAt: string | null | undefined;
}): string {
  return pipelineLeadShowsGranted(input) ? PIPELINE_GRANTED_LABEL : input.stageLabel;
}

export function grantedLeadNeedsReview(input: {
  stage: string;
  adminGrantedAt: string | null | undefined;
}): boolean {
  return pipelineLeadShowsGranted(input) && input.stage === 'trial';
}
