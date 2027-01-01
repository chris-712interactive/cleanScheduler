import { describe, expect, it } from 'vitest';
import {
  grantedLeadNeedsReview,
  pipelineLeadShowsGranted,
  pipelineLeadStageLabel,
} from '@/lib/admin/pipelineGrantDisplay';

describe('pipeline grant labels', () => {
  it('labels an admin-granted workspace as Granted instead of On trial', () => {
    expect(pipelineLeadShowsGranted({ adminGrantedAt: '2026-10-27T00:00:00.000Z' })).toBe(true);
    expect(
      pipelineLeadStageLabel({
        stage: 'trial',
        stageLabel: 'On trial',
        adminGrantedAt: '2026-10-27T00:00:00.000Z',
      }),
    ).toBe('Granted');
  });

  it('keeps the stored stage label when the workspace is not granted', () => {
    expect(
      pipelineLeadStageLabel({
        stage: 'trial',
        stageLabel: 'On trial',
        adminGrantedAt: null,
      }),
    ).toBe('On trial');
  });

  it('lists granted workspaces still stored as On trial for review', () => {
    expect(
      grantedLeadNeedsReview({
        stage: 'trial',
        adminGrantedAt: '2026-10-27T00:00:00.000Z',
      }),
    ).toBe(true);
    expect(
      grantedLeadNeedsReview({ stage: 'won', adminGrantedAt: '2026-10-27T00:00:00.000Z' }),
    ).toBe(false);
  });
});
