export const CUSTOMER_PAST_VISIT_PAGE_SIZE = 10;

export function parseCustomerVisitTab(raw: string | undefined): 'upcoming' | 'past' {
  return raw === 'past' ? 'past' : 'upcoming';
}

export function parseCustomerVisitPage(raw: string | undefined): number {
  const page = Number.parseInt(raw ?? '1', 10);
  if (!Number.isFinite(page) || page < 1) return 1;
  return page;
}

export function customerPastVisitRange(page: number): { from: number; to: number } {
  const from = (page - 1) * CUSTOMER_PAST_VISIT_PAGE_SIZE;
  return { from, to: from + CUSTOMER_PAST_VISIT_PAGE_SIZE - 1 };
}

export function clampCustomerVisitPage(page: number, pageCount: number): number {
  const last = Math.max(1, pageCount);
  if (page > last) return last;
  return page;
}
