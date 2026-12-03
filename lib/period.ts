export type Period = "all" | "month" | "week";

export function dateToUtc(dateStr: string): number {
  const [year, month, day] = dateStr.split("-").map(Number);
  return Date.UTC(year, month - 1, day);
}

export function utcToDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function addDays(dateStr: string, days: number): string {
  return utcToDate(dateToUtc(dateStr) + days * 86_400_000);
}

export function weekStart(dateStr: string): string {
  const dayOfWeek = new Date(dateToUtc(dateStr)).getUTCDay();
  return addDays(dateStr, -((dayOfWeek + 6) % 7));
}

export function monthStart(dateStr: string): string {
  return `${dateStr.slice(0, 7)}-01`;
}

export function addMonths(dateStr: string, months: number): string {
  const [year, month, day] = dateStr.split("-").map(Number);
  return utcToDate(Date.UTC(year, month - 1 + months, day));
}

export function shortDate(dateStr: string): string {
  return dateStr.slice(5);
}

export function periodRange(
  period: Period,
  today: string,
): { start: string; end: string } | null {
  if (period === "week") {
    const start = weekStart(today);
    return { start, end: addDays(start, 6) };
  }
  if (period === "month") {
    return { start: monthStart(today), end: today };
  }
  return null;
}
