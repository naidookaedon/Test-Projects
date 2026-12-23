const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

function toIso(year: number, month: number, day: number): string | null {
  if (year < 100) year += 2000;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}

/**
 * Parse a statement or receipt date into YYYY-MM-DD.
 *
 * South African banks write day-first dates, so "03/04/2026" is 3 April.
 * Supported: 2026-04-03, 2026/04/03, 20260403, 03/04/2026, 03-04-26,
 * 3 Apr 2026, 03 April 2026, Apr 3, 2026. Returns null if unparseable.
 */
export function parseStatementDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const text = raw.trim().replace(/,/g, ' ').replace(/\s+/g, ' ');

  let m = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ].*)?$/);
  if (m) return toIso(+m[1]!, +m[2]!, +m[3]!);

  m = text.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m) return toIso(+m[1]!, +m[2]!, +m[3]!);

  m = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})(?: .*)?$/);
  if (m) return toIso(+m[3]!, +m[2]!, +m[1]!);

  m = text.match(/^(\d{1,2})[ -]([A-Za-z]{3,9})[ -](\d{2}|\d{4})$/);
  if (m) {
    const month = MONTHS[m[2]!.toLowerCase().slice(0, 3)];
    return month ? toIso(+m[3]!, month, +m[1]!) : null;
  }

  m = text.match(/^([A-Za-z]{3,9}) (\d{1,2}) (\d{4})$/);
  if (m) {
    const month = MONTHS[m[1]!.toLowerCase().slice(0, 3)];
    return month ? toIso(+m[3]!, month, +m[2]!) : null;
  }

  return null;
}

/** "2026-04" for the month containing an ISO date. */
export function monthKey(isoDate: string): string {
  return isoDate.slice(0, 7);
}
