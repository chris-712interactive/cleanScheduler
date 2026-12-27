import type { QuoteLineFrequency } from '@/lib/tenant/quoteLineFrequency';
import type { ConsultationQuotePrefill } from '@/lib/visits/consultationIntake';

export type LeadQuoteLinePrefill = {
  serviceLabel: string;
  frequency: QuoteLineFrequency;
  frequencyDetail: string;
  estimatedHours: string;
};

function trimOrEmpty(value: string | null | undefined): string {
  return value?.trim() ?? '';
}

/** Lead values win. Consultation fills a field only when the lead left it blank. */
export function preferLeadThenConsultation(
  leadValue: string | null | undefined,
  consultationValue: string | null | undefined,
): string {
  const lead = trimOrEmpty(leadValue);
  if (lead) return lead;
  return trimOrEmpty(consultationValue);
}

/**
 * Booking requests are a one-time quote unless the visitor asked for recurring
 * service. Consultation cadence is used only when the lead named no service.
 */
export function quoteCadenceFromLeadServiceInterest(
  serviceInterest: string | null | undefined,
): QuoteLineFrequency | null {
  const raw = trimOrEmpty(serviceInterest).toLowerCase();
  if (!raw) return null;
  if (/\bbi-?weekly\b|\bevery two weeks\b|\bevery 2 weeks\b/.test(raw)) return 'biweekly';
  if (/\bmonthly\b/.test(raw)) return 'monthly';
  if (/\bweekly\b/.test(raw)) return 'weekly';
  if (/\brecurring\b/.test(raw)) return 'weekly';
  return 'one_time';
}

export function leadQuoteLinePrefill(input: {
  serviceInterest?: string | null;
  consultationPrefill?: ConsultationQuotePrefill | null;
}): LeadQuoteLinePrefill {
  const leadCadence = quoteCadenceFromLeadServiceInterest(input.serviceInterest);
  const leadLabel = trimOrEmpty(input.serviceInterest);
  const consultation = input.consultationPrefill ?? null;

  return {
    serviceLabel: leadLabel || trimOrEmpty(consultation?.serviceLabel),
    frequency: leadCadence ?? consultation?.frequency ?? 'one_time',
    frequencyDetail: leadCadence ? '' : trimOrEmpty(consultation?.frequencyDetail),
    estimatedHours: trimOrEmpty(consultation?.estimatedHours),
  };
}

export function mergeLeadAndConsultationQuotePrefill(input: {
  leadBedrooms?: string | null;
  leadBathrooms?: string | null;
  leadSqft?: string | null;
  leadOfficeNotes?: string | null;
  consultationPrefill?: ConsultationQuotePrefill | null;
}): {
  bedrooms: string;
  bathrooms: string;
  sqft: string;
  officeNotes: string;
  stories: string;
  accessNotes: string;
} {
  const consultation = input.consultationPrefill ?? null;
  return {
    bedrooms: preferLeadThenConsultation(input.leadBedrooms, consultation?.bedrooms),
    bathrooms: preferLeadThenConsultation(input.leadBathrooms, consultation?.bathrooms),
    sqft: preferLeadThenConsultation(input.leadSqft, consultation?.sqft),
    officeNotes: preferLeadThenConsultation(input.leadOfficeNotes, consultation?.officeNotes),
    stories: trimOrEmpty(consultation?.stories),
    accessNotes: trimOrEmpty(consultation?.accessNotes),
  };
}
