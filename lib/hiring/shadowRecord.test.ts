import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  SHADOW_PAY_ENTERS_PAYROLL_EXPORT,
  centsToPayInput,
  parseAgreedPayCents,
  parseShadowFormFields,
  planShadowSave,
  resolveShadowMeetingText,
  type ShadowSaveInput,
} from '@/lib/hiring/shadowRecord';

const NOW = new Date('2026-12-18T15:00:00.000Z');
const PROPERTY_ADDRESS = '418 Palm Bay Road';

function input(overrides: Partial<ShadowSaveInput> = {}): ShadowSaveInput {
  return {
    openingKind: 'field',
    interviewKind: 'paid_shadow',
    applicationId: 'app-1',
    slot: { id: 'slot-1', heldByApplicationId: 'app-1' },
    requestedVisitId: 'visit-1',
    visit: { id: 'visit-1', propertyAddressLine1: PROPERTY_ADDRESS },
    accompaniedByUserId: 'lead-1',
    accompanyingMemberActive: true,
    meetingText: 'Meet at the shop at 7:45',
    customerSite: false,
    backgroundCheckStarted: false,
    agreedDurationMinutes: 120,
    agreedPayCents: 3600,
    outcome: 'pending',
    actorUserId: 'owner-1',
    now: NOW,
    existing: null,
    ...overrides,
  };
}

describe('hiring shadow record', () => {
  it('keeps the office meeting point and does not copy the customer address', () => {
    const meeting = resolveShadowMeetingText('  Shop at 7:45  ', PROPERTY_ADDRESS);
    expect(meeting.ok).toBe(true);
    if (!meeting.ok) return;
    expect(meeting.value).toBe('Shop at 7:45');
    expect(meeting.value).not.toBe(PROPERTY_ADDRESS);

    const copied = resolveShadowMeetingText(`  ${PROPERTY_ADDRESS}  `, PROPERTY_ADDRESS);
    expect(copied.ok).toBe(false);

    const plan = planShadowSave(input());
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.row.meeting_text).toBe('Meet at the shop at 7:45');
    expect(plan.row.meeting_text).not.toContain(PROPERTY_ADDRESS);
    expect(JSON.stringify(plan.row)).not.toContain('tenant_scheduled_visit_assignees');
    expect(SHADOW_PAY_ENTERS_PAYROLL_EXPORT).toBe(false);
  });

  it('rejects a customer-site shadow without attestation or an accompanying member', () => {
    const noMember = planShadowSave(
      input({
        customerSite: true,
        backgroundCheckStarted: true,
        accompaniedByUserId: null,
        accompanyingMemberActive: false,
      }),
    );
    expect(noMember.ok).toBe(false);
    if (noMember.ok) return;
    expect(noMember.error).toMatch(/accompanying team member/i);

    const noAttestation = planShadowSave(
      input({ customerSite: true, backgroundCheckStarted: false }),
    );
    expect(noAttestation.ok).toBe(false);
    if (noAttestation.ok) return;
    expect(noAttestation.error).toMatch(/background check started/i);
  });

  it('records attestation, pay, and a visit without an assignee field', () => {
    const plan = planShadowSave(
      input({ customerSite: true, backgroundCheckStarted: true, outcome: 'completed' }),
    );
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.eventType).toBe('shadow_outcome');
    expect(plan.row.visit_id).toBe('visit-1');
    expect(plan.row.accompanied_by_user_id).toBe('lead-1');
    expect(plan.row.customer_site).toBe(true);
    expect(plan.row.background_check_attested_at).toBe(NOW.toISOString());
    expect(plan.row.background_check_attested_by).toBe('owner-1');
    expect(plan.row.agreed_pay_cents).toBe(3600);
    expect(plan.row.outcome).toBe('completed');
    expect(plan.row.outcome_recorded_by).toBe('owner-1');
    expect(plan.row).not.toHaveProperty('user_id');
  });

  it('does not let a recorded outcome return to pending', () => {
    const plan = planShadowSave(
      input({
        outcome: 'pending',
        existing: {
          outcome: 'completed',
          backgroundCheckAttestedAt: NOW.toISOString(),
          backgroundCheckAttestedBy: 'owner-1',
          outcomeRecordedAt: NOW.toISOString(),
          outcomeRecordedBy: 'owner-1',
        },
      }),
    );
    expect(plan.ok).toBe(false);
    if (plan.ok) return;
    expect(plan.error).toMatch(/recorded outcome/i);
  });

  it('allows a correction from no-show to completed and keeps the first attestation', () => {
    const attestedAt = '2026-12-17T15:00:00.000Z';
    const plan = planShadowSave(
      input({
        outcome: 'completed',
        backgroundCheckStarted: true,
        existing: {
          outcome: 'applicant_no_show',
          backgroundCheckAttestedAt: attestedAt,
          backgroundCheckAttestedBy: 'lead-1',
          outcomeRecordedAt: '2026-12-17T18:00:00.000Z',
          outcomeRecordedBy: 'lead-1',
        },
      }),
    );
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.row.outcome).toBe('completed');
    expect(plan.row.background_check_attested_at).toBe(attestedAt);
    expect(plan.row.background_check_attested_by).toBe('lead-1');
    expect(plan.row.outcome_recorded_by).toBe('owner-1');
    expect(plan.eventType).toBe('shadow_outcome');
  });

  it('rejects a visit or member that did not resolve inside the workspace', () => {
    const visit = planShadowSave(input({ requestedVisitId: 'visit-other', visit: null }));
    expect(visit.ok).toBe(false);
    const member = planShadowSave(
      input({ accompaniedByUserId: 'other-tenant', accompanyingMemberActive: false }),
    );
    expect(member.ok).toBe(false);
  });

  it('rejects another applicant’s slot and a non-shadow opening', () => {
    const slot = planShadowSave(input({ slot: { id: 'slot-2', heldByApplicationId: 'app-2' } }));
    expect(slot.ok).toBe(false);
    const office = planShadowSave(input({ openingKind: 'office', interviewKind: 'office' }));
    expect(office.ok).toBe(false);
  });

  it('parses pay and duration and rejects a bad outcome', () => {
    expect(parseAgreedPayCents('36')).toEqual({ ok: true, value: 3600 });
    expect(parseAgreedPayCents('36.5')).toEqual({ ok: true, value: 3650 });
    expect(parseAgreedPayCents('')).toEqual({ ok: true, value: null });
    expect(parseAgreedPayCents('-1').ok).toBe(false);
    expect(parseAgreedPayCents('10000.01').ok).toBe(false);
    expect(centsToPayInput(3650)).toBe('36.50');

    const parsed = parseShadowFormFields({
      slotId: 'slot-1',
      visitId: '',
      accompaniedByUserId: 'lead-1',
      meetingText: 'Shop',
      customerSite: false,
      backgroundCheckStarted: false,
      durationRaw: '90',
      payRaw: '36.50',
      outcome: 'pending',
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.agreedPayCents).toBe(3650);
    expect(parsed.value.visitId).toBeNull();

    const bad = parseShadowFormFields({
      slotId: 'slot-1',
      visitId: '',
      accompaniedByUserId: 'lead-1',
      meetingText: 'Shop',
      customerSite: false,
      backgroundCheckStarted: false,
      durationRaw: '90',
      payRaw: '36',
      outcome: 'pass',
    });
    expect(bad.ok).toBe(false);
  });

  it('leaves payroll export off the shadow table', () => {
    const source = readFileSync(new URL('../reports/cleanerPayReport.ts', import.meta.url), 'utf8');
    expect(source).not.toContain('tenant_hiring_shadows');
    expect(source).not.toContain('agreed_pay_cents');
  });
});
