import {
  customerHasAnyNameParts,
  formatCustomerDisplayName,
} from '@/lib/tenant/customerIdentityName';
import { formatPropertyAddressLine } from '@/lib/tenant/formatPropertyAddress';
import type { QuoteListEmbedRow } from '@/lib/tenant/quoteEmbedTypes';
import { quoteDisplayLabel } from '@/lib/billing/importedQuoteFields';

export type QuoteBoardCardDisplay = {
  headline: string;
  serviceLine: string;
  dateLabel: string;
};

export function getQuoteBoardCardDisplay(quote: QuoteListEmbedRow): QuoteBoardCardDisplay {
  const ident = quote.customers?.customer_identities;
  const customerName =
    ident && customerHasAnyNameParts(ident) ? formatCustomerDisplayName(ident) : '';
  const prop = quote.tenant_customer_properties;
  const propertyLabel = prop?.label?.trim() || '';
  const isGenericPrimaryLabel = /^primary\s+service\s+location$/i.test(propertyLabel);
  const displayPropertyLabel = isGenericPrimaryLabel ? '' : propertyLabel;
  const site = prop ? formatPropertyAddressLine(prop) : '';

  const headline =
    customerName || displayPropertyLabel || (quote.customer_id ? 'Linked customer' : quote.title);

  const quoteLabel = quoteDisplayLabel({
    title: quote.title,
    importedQuoteId: quote.imported_quote_id,
    importedSource: quote.imported_source,
    showSource: Boolean(quote.importedSourceCollision),
  });

  const serviceLine =
    displayPropertyLabel && quoteLabel !== headline
      ? quoteLabel
      : site || (customerName && quoteLabel !== customerName ? quoteLabel : '');

  const dateLabel = new Date(quote.created_at).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

  return { headline, serviceLine, dateLabel };
}
