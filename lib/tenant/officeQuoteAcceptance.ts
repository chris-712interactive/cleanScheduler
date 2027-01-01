export const OFFICE_QUOTE_ACCEPTANCE_AGENT = 'office-recorded-phone-acceptance';

export function isOfficeRecordedQuoteAcceptance(userAgent: string | null | undefined): boolean {
  return (userAgent ?? '').trim() === OFFICE_QUOTE_ACCEPTANCE_AGENT;
}
