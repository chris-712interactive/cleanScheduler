/**
 * Jobber quote total rule.
 *
 * Jobber's quotes-report help describes both Subtotal ($) and Total ($) as
 * "Value before taxes and discounts". Until a real export is checked, a row
 * with tax or a discount is treated as an uncertain final total.
 *
 * Change this file only after a real Jobber quotes export is reviewed.
 */
export const JOBBER_QUOTE_TOTAL_UNCERTAIN_REASON =
  'Jobber lists Subtotal and Total as amounts before taxes and discounts. This row has tax or a discount, so the final total is uncertain. It stays unchecked until you review the exact total that will be imported.';

export function jobberQuoteTotalIsUncertain(params: {
  source: string;
  taxCents: number | null;
  discountCents: number | null;
  taxPercent: number | null;
}): boolean {
  if (params.source !== 'jobber') return false;
  return (
    (params.taxCents != null && params.taxCents !== 0) ||
    (params.discountCents != null && params.discountCents !== 0) ||
    (params.taxPercent != null && params.taxPercent !== 0)
  );
}
