import type { JobTypeCatalogEntry } from '@/lib/tenant/jobTypeCatalog';
import type { QuoteLinePricingMethod } from '@/lib/tenant/quoteLinePricingMethod';

export type JobTypeQuotePrice = {
  pricingMethod: QuoteLinePricingMethod | 'beds_baths';
  amountCents: number | null;
  hourlyRateCents: number | null;
  sqftRateCents: number | null;
  bedroomCents: number | null;
  bathroomCents: number | null;
};

export function formatJobTypeSettingsPrice(price: JobTypeQuotePrice | null): string | null {
  if (!price) return null;
  if (price.pricingMethod === 'beds_baths') {
    const parts = [];
    if (price.bedroomCents && price.bedroomCents > 0) {
      parts.push(`$${(price.bedroomCents / 100).toFixed(2)}/bedroom`);
    }
    if (price.bathroomCents && price.bathroomCents > 0) {
      parts.push(`$${(price.bathroomCents / 100).toFixed(2)}/bathroom`);
    }
    return parts.length > 0 ? parts.join(' · ') : null;
  }
  if (price.pricingMethod === 'per_sqft' && price.sqftRateCents && price.sqftRateCents > 0) {
    return `$${(price.sqftRateCents / 100).toFixed(2)}/sq ft`;
  }
  if (price.pricingMethod === 'hourly' && price.hourlyRateCents && price.hourlyRateCents > 0) {
    return `$${(price.hourlyRateCents / 100).toFixed(2)}/hr`;
  }
  if (price.amountCents && price.amountCents > 0) {
    return `$${(price.amountCents / 100).toFixed(2)}`;
  }
  return null;
}

export function quotePrefillFromJobType(params: {
  entry: JobTypeCatalogEntry;
  price: JobTypeQuotePrice | null;
  durationHours: number | null;
  sqft: number | null;
  bedrooms: number | null;
  bathrooms: number | null;
}): {
  pricing_method: QuoteLinePricingMethod;
  amount_dollars: string;
  estimated_hours: string;
  sqft_rate_dollars: string;
  billable_sqft: string;
  hint: string | null;
} {
  const hours =
    params.durationHours && params.durationHours > 0
      ? params.durationHours
      : params.entry.estimated_hours;
  const estimated_hours = hours > 0 ? String(hours) : '';
  const price = params.price;
  if (!price) {
    return {
      pricing_method: 'flat',
      amount_dollars: '',
      estimated_hours,
      sqft_rate_dollars: '',
      billable_sqft: '',
      hint: null,
    };
  }

  if (price.pricingMethod === 'hourly' && price.hourlyRateCents && price.hourlyRateCents > 0) {
    if (!hours || hours <= 0) {
      return {
        pricing_method: 'hourly',
        amount_dollars: '',
        estimated_hours,
        sqft_rate_dollars: '',
        billable_sqft: '',
        hint: 'Add a duration to fill the hourly price.',
      };
    }
    return {
      pricing_method: 'hourly',
      amount_dollars: ((price.hourlyRateCents * hours) / 100).toFixed(2),
      estimated_hours,
      sqft_rate_dollars: '',
      billable_sqft: '',
      hint: null,
    };
  }

  if (price.pricingMethod === 'per_sqft' && price.sqftRateCents && price.sqftRateCents > 0) {
    if (!params.sqft || params.sqft <= 0) {
      return {
        pricing_method: 'per_sqft',
        amount_dollars: '',
        estimated_hours,
        sqft_rate_dollars: (price.sqftRateCents / 100).toFixed(2),
        billable_sqft: '',
        hint: 'Add square feet to fill the price.',
      };
    }
    return {
      pricing_method: 'per_sqft',
      amount_dollars: ((price.sqftRateCents * params.sqft) / 100).toFixed(2),
      estimated_hours,
      sqft_rate_dollars: (price.sqftRateCents / 100).toFixed(2),
      billable_sqft: String(params.sqft),
      hint: null,
    };
  }

  if (price.pricingMethod === 'beds_baths') {
    if (
      params.bedrooms == null ||
      params.bathrooms == null ||
      params.bedrooms < 0 ||
      params.bathrooms < 0
    ) {
      return {
        pricing_method: 'flat',
        amount_dollars: '',
        estimated_hours,
        sqft_rate_dollars: '',
        billable_sqft: '',
        hint: 'Add bedrooms and bathrooms to fill the price.',
      };
    }
    const cents =
      (price.bedroomCents ?? 0) * params.bedrooms +
      Math.round((price.bathroomCents ?? 0) * params.bathrooms);
    return {
      pricing_method: 'flat',
      amount_dollars: cents > 0 ? (cents / 100).toFixed(2) : '',
      estimated_hours,
      sqft_rate_dollars: '',
      billable_sqft: '',
      hint: cents > 0 ? null : 'Add bedrooms and bathrooms to fill the price.',
    };
  }

  if (price.amountCents && price.amountCents > 0) {
    return {
      pricing_method: 'flat',
      amount_dollars: (price.amountCents / 100).toFixed(2),
      estimated_hours,
      sqft_rate_dollars: '',
      billable_sqft: '',
      hint: null,
    };
  }

  return {
    pricing_method: 'flat',
    amount_dollars: '',
    estimated_hours,
    sqft_rate_dollars: '',
    billable_sqft: '',
    hint: null,
  };
}
