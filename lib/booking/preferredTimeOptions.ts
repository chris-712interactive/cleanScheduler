/** Public `/book` preferred-time choices. Empty value means the visitor left the default. */
export const BOOKING_PREFERRED_TIME_OPTIONS = [
  { value: '', label: 'Flexible' },
  { value: 'morning', label: 'Morning' },
  { value: 'afternoon', label: 'Afternoon' },
  { value: 'evening', label: 'Evening' },
] as const;

export function bookingPreferredTimeLabelsAreUnique(
  options: ReadonlyArray<{ label: string }> = BOOKING_PREFERRED_TIME_OPTIONS,
): boolean {
  const labels = options.map((option) => option.label.trim().toLowerCase());
  return new Set(labels).size === labels.length;
}
