/**
 * Money is stored and transmitted as integer cents to avoid floating point
 * drift. Negative values are money out (expenses), positive values are money in.
 */

const zarFormatter = new Intl.NumberFormat('en-ZA', {
  style: 'currency',
  currency: 'ZAR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatZar(cents: number): string {
  return zarFormatter.format(cents / 100);
}

/**
 * Parse an amount as written on a South African bank statement or receipt.
 *
 * Handles: "R 1 234,56", "1,234.56", "-45.00", "(45.00)", "45.00 DR", "45.00CR",
 * "1 234.5" and non-breaking spaces. Returns integer cents, or null when the
 * text is not a recognisable amount.
 */
export function parseZarAmount(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? Math.round(raw * 100) : null;
  }

  let text = raw.trim().replace(/[  ]/g, ' ');
  if (text === '') return null;

  let negative = false;
  if (/^\(.*\)$/.test(text)) {
    negative = true;
    text = text.slice(1, -1);
  }

  const suffix = text.match(/\s*(DR|CR|Dr|Cr|dr|cr)\.?$/);
  if (suffix) {
    if (suffix[1]!.toUpperCase() === 'DR') negative = true;
    text = text.slice(0, suffix.index);
  }

  text = text.replace(/^R\s*/i, '').replace(/ZAR/i, '').trim();
  if (text.startsWith('-')) {
    negative = !negative;
    text = text.slice(1).trim();
  } else if (text.startsWith('+')) {
    text = text.slice(1).trim();
  }
  text = text.replace(/^R\s*/i, '');

  if (!/^[\d\s.,]+$/.test(text) || !/\d/.test(text)) return null;
  text = text.replace(/\s/g, '');

  const lastDot = text.lastIndexOf('.');
  const lastComma = text.lastIndexOf(',');
  let normalised: string;

  if (lastDot !== -1 && lastComma !== -1) {
    // Whichever separator comes last is the decimal mark.
    const decimal = lastDot > lastComma ? '.' : ',';
    const thousands = decimal === '.' ? ',' : '.';
    normalised = text.split(thousands).join('').replace(decimal, '.');
  } else if (lastComma !== -1) {
    const decimals = text.length - lastComma - 1;
    const commaCount = text.split(',').length - 1;
    normalised =
      commaCount === 1 && decimals > 0 && decimals <= 2
        ? text.replace(',', '.')
        : text.split(',').join('');
  } else if (lastDot !== -1) {
    const dotCount = text.split('.').length - 1;
    const decimals = text.length - lastDot - 1;
    normalised = dotCount > 1 || decimals === 3 ? text.split('.').join('') : text;
  } else {
    normalised = text;
  }

  const value = Number(normalised);
  if (!Number.isFinite(value)) return null;
  const cents = Math.round(value * 100);
  return negative ? -cents : cents;
}
