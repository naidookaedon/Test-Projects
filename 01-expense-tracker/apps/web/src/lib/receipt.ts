import { parseStatementDate, parseZarAmount } from '@expense/shared';

export interface ReceiptFields {
  merchant: string;
  date: string | null;
  /** Positive cents; the caller records it as money out. */
  totalCents: number | null;
}

const AMOUNT = /(?:R\s?)?-?\d{1,3}(?:[ ,]\d{3})*[.,]\d{2}\b|(?:R\s?)?-?\d+[.,]\d{2}\b/g;
const TOTAL_LINE = /\b(total|amount due|balance due|to pay|amount payable|grand total)\b/i;
const NOT_TOTAL = /\b(sub\s?-?total|vat|tax|change|tendered|cash|savings|discount|points|excl)\b/i;
const NOT_MERCHANT = /^(tax invoice|invoice|receipt|vat (no|reg)|tel|www\.|http|cashier|till|slip|date|time)/i;

const DATE_PATTERNS = [
  /\b\d{4}[-/.]\d{1,2}[-/.]\d{1,2}\b/,
  /\b\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}\b/,
  /\b\d{1,2}[ -](jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[ -]\d{2,4}\b/i,
];

function amountsIn(line: string): number[] {
  return [...line.matchAll(AMOUNT)]
    .map((m) => parseZarAmount(m[0]))
    .filter((c): c is number => c !== null && c > 0);
}

/**
 * Pull the merchant, date and total out of OCR text. OCR is noisy, so this
 * only proposes values; the user confirms or corrects them before saving.
 */
export function parseReceiptText(text: string): ReceiptFields {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  const merchant =
    lines.find((l) => /[a-z]{3,}/i.test(l) && !NOT_MERCHANT.test(l) && amountsIn(l).length === 0 && l.length <= 48) ?? '';

  let date: string | null = null;
  for (const line of lines) {
    for (const pattern of DATE_PATTERNS) {
      const m = line.match(pattern);
      const parsed = m ? parseStatementDate(m[0]) : null;
      if (parsed) {
        date = parsed;
        break;
      }
    }
    if (date) break;
  }

  // Prefer the last "total" line (receipts list subtotals first), else the largest amount.
  const totalCandidates = lines.filter((l) => TOTAL_LINE.test(l) && !NOT_TOTAL.test(l)).flatMap(amountsIn);
  const allAmounts = lines.flatMap(amountsIn);
  const totalCents =
    totalCandidates.length > 0
      ? totalCandidates[totalCandidates.length - 1]!
      : allAmounts.length > 0
        ? Math.max(...allAmounts)
        : null;

  return { merchant: titleCase(merchant), date, totalCents };
}

function titleCase(s: string): string {
  if (s !== s.toUpperCase()) return s;
  return s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

export const RECEIPT_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/bmp'];
export const RECEIPT_MAX_BYTES = 10 * 1024 * 1024;

export function receiptFileProblem(file: File): string | null {
  if (!RECEIPT_TYPES.includes(file.type)) return 'Choose a photo of the receipt (JPG, PNG or WebP).';
  if (file.size === 0) return 'That file is empty.';
  if (file.size > RECEIPT_MAX_BYTES) return 'That image is over 10 MB. Try a smaller photo.';
  return null;
}

export function csvFileProblem(file: File): string | null {
  if (!/\.(csv|txt)$/i.test(file.name)) return 'Choose a .csv file exported from your bank.';
  if (file.size === 0) return 'That file is empty.';
  if (file.size > 2 * 1024 * 1024) return 'That file is over 2 MB. Export a shorter date range.';
  return null;
}
