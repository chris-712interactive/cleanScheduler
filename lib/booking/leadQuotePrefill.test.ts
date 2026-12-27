import { describe, expect, it } from 'vitest';
import {
  leadQuoteLinePrefill,
  mergeLeadAndConsultationQuotePrefill,
  preferLeadThenConsultation,
  quoteCadenceFromLeadServiceInterest,
} from './leadQuotePrefill';
import type { ConsultationQuotePrefill } from '@/lib/visits/consultationIntake';

const consultation: ConsultationQuotePrefill = {
  propertyKind: 'residential',
  sqft: '2500',
  bedrooms: '4',
  bathrooms: '2.5',
  stories: '2',
  accessNotes: 'Lockbox on the porch',
  officeNotes: 'Service: Recurring maintenance\nHow often: Weekly',
  scopeInclusions: ['Kitchen'],
  scopeExclusions: 'Windows',
  serviceLabel: 'Recurring maintenance',
  frequency: 'weekly',
  frequencyDetail: '',
  estimatedHours: '3',
  crewSize: '2',
};

describe('lead quote prefill precedence', () => {
  it('keeps a lead value and falls back to consultation only when the lead is blank', () => {
    expect(preferLeadThenConsultation('3', '4')).toBe('3');
    expect(preferLeadThenConsultation('  ', '4')).toBe('4');
    expect(preferLeadThenConsultation(null, '4')).toBe('4');
  });

  it('maps a one-time booking request away from weekly consultation cadence', () => {
    expect(quoteCadenceFromLeadServiceInterest('Standard clean')).toBe('one_time');
    expect(quoteCadenceFromLeadServiceInterest('Deep clean')).toBe('one_time');
    expect(quoteCadenceFromLeadServiceInterest('Recurring service')).toBe('weekly');
    expect(quoteCadenceFromLeadServiceInterest('')).toBeNull();
  });

  it('keeps lead home size and notes over an older consultation', () => {
    const merged = mergeLeadAndConsultationQuotePrefill({
      leadBedrooms: '3',
      leadBathrooms: '2',
      leadSqft: '1400',
      leadOfficeNotes: 'Please quote a standard clean.\nPreferred date: 2026-05-20',
      consultationPrefill: consultation,
    });
    expect(merged.bedrooms).toBe('3');
    expect(merged.bathrooms).toBe('2');
    expect(merged.sqft).toBe('1400');
    expect(merged.officeNotes).toContain('Please quote a standard clean.');
    expect(merged.officeNotes).not.toContain('Recurring maintenance');
    expect(merged.stories).toBe('2');
    expect(merged.accessNotes).toBe('Lockbox on the porch');
  });

  it('uses consultation home size when the lead omitted it', () => {
    const merged = mergeLeadAndConsultationQuotePrefill({
      leadBedrooms: '',
      leadBathrooms: null,
      leadSqft: undefined,
      leadOfficeNotes: '',
      consultationPrefill: consultation,
    });
    expect(merged.bedrooms).toBe('4');
    expect(merged.bathrooms).toBe('2.5');
    expect(merged.sqft).toBe('2500');
    expect(merged.officeNotes).toContain('Recurring maintenance');
  });

  it('defaults the pricing line to the lead service and one-time cadence', () => {
    const line = leadQuoteLinePrefill({
      serviceInterest: 'Standard clean',
      consultationPrefill: consultation,
    });
    expect(line.serviceLabel).toBe('Standard clean');
    expect(line.frequency).toBe('one_time');
    expect(line.estimatedHours).toBe('3');
  });
});
