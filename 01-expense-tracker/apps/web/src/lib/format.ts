export { formatZar } from '@expense/shared';

export const currentMonth = (): string => new Date().toISOString().slice(0, 7);

export function addMonths(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 + delta, 1)).toISOString().slice(0, 7);
}

const monthLong = new Intl.DateTimeFormat('en-ZA', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const monthShort = new Intl.DateTimeFormat('en-ZA', { month: 'short', timeZone: 'UTC' });
const dayFormat = new Intl.DateTimeFormat('en-ZA', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

export const monthLabel = (month: string) => monthLong.format(new Date(`${month}-01T00:00:00Z`));
export const monthShortLabel = (month: string) => monthShort.format(new Date(`${month}-01T00:00:00Z`));
export const dateLabel = (iso: string) => dayFormat.format(new Date(`${iso}T00:00:00Z`));

/** Turn a user-typed rand value ("1 234,50", "R99.99") into cents. */
export { parseZarAmount } from '@expense/shared';
