/** UTC calendar boundaries for an operator-configured monthly period. Days 29–31 clamp to the last day of short months. */
export function usagePeriod(now: Date, day: number, hour: number, minute: number): { start: Date; end: Date } {
  if (!Number.isFinite(now.getTime()) || !Number.isInteger(day) || day < 1 || day > 31 ||
      !Number.isInteger(hour) || hour < 0 || hour > 23 || !Number.isInteger(minute) || minute < 0 || minute > 59) {
    throw new RangeError('Invalid usage period configuration.');
  }
  const boundary = (year: number, month: number): Date => {
    const first = new Date(Date.UTC(year, month, 1));
    const y = first.getUTCFullYear();
    const m = first.getUTCMonth();
    const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    return new Date(Date.UTC(y, m, Math.min(day, last), hour, minute));
  };
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const current = boundary(year, month);
  return now.getTime() < current.getTime()
    ? { start: boundary(year, month - 1), end: current }
    : { start: current, end: boundary(year, month + 1) };
}
