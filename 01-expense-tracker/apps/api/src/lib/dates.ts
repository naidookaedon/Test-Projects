/** Postgres DATE columns map to JS Dates at UTC midnight. */
export const toDbDate = (iso: string): Date => new Date(`${iso}T00:00:00Z`);

export const fromDbDate = (date: Date): string => date.toISOString().slice(0, 10);

/** First day of a YYYY-MM month and first day of the following month, for range queries. */
export function monthRange(month: string): { gte: Date; lt: Date } {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return { gte: new Date(Date.UTC(y, m - 1, 1)), lt: new Date(Date.UTC(y, m, 1)) };
}

/** The `count` months ending with `month`, oldest first. */
export function previousMonths(month: string, count: number): string[] {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - (count - 1 - i), 1));
    return d.toISOString().slice(0, 7);
  });
}
