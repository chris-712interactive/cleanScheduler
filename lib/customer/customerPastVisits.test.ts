import { describe, expect, it } from 'vitest';
import {
  clampCustomerVisitPage,
  customerPastVisitRange,
  parseCustomerVisitPage,
  parseCustomerVisitTab,
} from './customerPastVisits';

describe('customer past visits paging', () => {
  it('defaults to the upcoming tab and page 1', () => {
    expect(parseCustomerVisitTab(undefined)).toBe('upcoming');
    expect(parseCustomerVisitTab('past')).toBe('past');
    expect(parseCustomerVisitPage(undefined)).toBe(1);
    expect(parseCustomerVisitPage('0')).toBe(1);
    expect(customerPastVisitRange(2)).toEqual({ from: 10, to: 19 });
    expect(clampCustomerVisitPage(9, 3)).toBe(3);
    expect(clampCustomerVisitPage(1, 0)).toBe(1);
  });
});
