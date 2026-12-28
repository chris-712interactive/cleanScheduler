/** Trial-end dates and trial-ending copy belong only on a trialing subscription. */
export function billingStatusShowsTrialEnd(status: string | null | undefined): boolean {
  return status === 'trialing';
}

export function trialDaysRemainingForDashboard(
  status: string | null | undefined,
  daysRemaining: number | null | undefined,
): number | null {
  if (!billingStatusShowsTrialEnd(status)) return null;
  return daysRemaining ?? null;
}
