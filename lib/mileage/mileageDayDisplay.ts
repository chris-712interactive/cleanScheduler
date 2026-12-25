import type { MileageDayStatus } from '@/lib/mileage/model';

export function formatMileageWorkDate(workDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(workDate.trim());
  if (!match) return workDate;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utc = Date.UTC(year, month - 1, day, 12, 0, 0);
  if (!Number.isFinite(utc)) return workDate;
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(utc));
}

export function mileageDayStatusLabel(status: MileageDayStatus): string {
  if (status === 'confirmed') return 'Confirmed';
  if (status === 'approved') return 'Approved by the office';
  return 'Not confirmed yet';
}

export function mileagePayLabel(input: {
  reimbursementEnabled: boolean;
  vehicle: 'personal' | 'company';
  amountLabel: string;
}): string {
  if (!input.reimbursementEnabled) return 'Mileage log';
  if (input.vehicle === 'company') return 'Company van · $0.00';
  return input.amountLabel;
}
