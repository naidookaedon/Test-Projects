import { createHash } from 'node:crypto';
import { parse } from 'csv-parse/sync';
import {
  normaliseDescription,
  parseStatementDate,
  parseZarAmount,
  type ColumnMapping,
} from '@expense/shared';
import { HttpError } from '../lib/errors.js';

export const MAX_DATA_ROWS = 5000;
const HEADER_SCAN_ROWS = 15;

export interface ParsedRow {
  line: number;
  date: string | null;
  description: string;
  amountCents: number | null;
  reason?: string;
}

export interface ParsedCsv {
  headers: string[];
  layout: string | null;
  mapping: ColumnMapping | null;
  rows: ParsedRow[];
  /** First few raw data rows, so the client can show columns for manual mapping. */
  sampleRows: string[][];
}

// ---- Decoding -----------------------------------------------------------

/** Decode an uploaded file to text, rejecting anything that looks binary. */
export function decodeCsv(buffer: Buffer): string {
  if (buffer.length === 0) throw new HttpError(400, 'bad_upload', 'The file is empty');

  let text: string;
  if (buffer[0] === 0xff && buffer[1] === 0xfe) {
    text = buffer.subarray(2).toString('utf16le');
  } else if (buffer[0] === 0xfe && buffer[1] === 0xff) {
    const swapped = Buffer.from(buffer.subarray(2));
    swapped.swap16();
    text = swapped.toString('utf16le');
  } else {
    text = buffer.toString('utf8').replace(/^﻿/, '');
  }

  if (text.includes('\u0000') || text.slice(0, 2000).includes('�')) {
    throw new HttpError(400, 'bad_upload', "This doesn't look like a CSV file. Export your statement as CSV and try again.");
  }
  if (text.trim() === '') throw new HttpError(400, 'bad_upload', 'The file is empty');
  return text;
}

/** Pick the delimiter that splits the first lines into the most consistent number of columns. */
export function detectDelimiter(text: string): string {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '').slice(0, 20);
  let best = ',';
  let bestScore = -1;
  for (const delimiter of [',', ';', '\t', '|']) {
    const counts = lines.map((l) => l.split(delimiter).length - 1).filter((c) => c > 0);
    if (counts.length === 0) continue;
    const mode = Math.max(...counts);
    const consistent = counts.filter((c) => c === mode).length;
    const score = consistent * 10 + mode;
    if (score > bestScore) {
      best = delimiter;
      bestScore = score;
    }
  }
  return best;
}

// ---- Header detection ---------------------------------------------------

const SYNONYMS = {
  date: ['date', 'transaction date', 'trans date', 'posting date', 'posted date', 'value date', 'txn date'],
  description: ['description', 'details', 'narrative', 'transaction description', 'reference', 'merchant', 'payee', 'memo', 'transaction'],
  amount: ['amount', 'transaction amount', 'value', 'amount (zar)', 'amount zar', 'amt'],
  debit: ['debit', 'debits', 'debit amount', 'money out', 'withdrawal', 'withdrawals', 'paid out'],
  credit: ['credit', 'credits', 'credit amount', 'money in', 'deposit', 'deposits', 'paid in'],
} as const;

type Field = keyof typeof SYNONYMS;

const normaliseHeader = (h: string) => h.toLowerCase().replace(/[_*:]/g, ' ').replace(/\s+/g, ' ').trim();

function matchField(header: string): Field | null {
  const h = normaliseHeader(header);
  for (const field of Object.keys(SYNONYMS) as Field[]) {
    if ((SYNONYMS[field] as readonly string[]).includes(h)) return field;
  }
  return null;
}

function mappingFromHeaders(headers: string[]): ColumnMapping | null {
  const found: Partial<Record<Field, number>> = {};
  headers.forEach((h, i) => {
    const field = matchField(h);
    if (field && found[field] === undefined) found[field] = i;
  });
  if (found.date === undefined || found.description === undefined) return null;
  if (found.amount === undefined && found.debit === undefined && found.credit === undefined) return null;
  return {
    date: found.date,
    description: found.description,
    ...(found.amount !== undefined
      ? { amount: found.amount }
      : { debit: found.debit, credit: found.credit }),
  };
}

// ---- Headerless inference -----------------------------------------------

/**
 * Guess columns for a file with no header row. Among numeric columns, the
 * running balance is the one whose row-to-row change equals another column,
 * and that other column is the amount.
 */
export function inferMapping(rows: string[][]): ColumnMapping | null {
  const sample = rows.slice(0, 30);
  if (sample.length === 0) return null;
  const width = Math.max(...sample.map((r) => r.length));
  const share = (col: number, test: (v: string) => boolean) =>
    sample.filter((r) => r[col] !== undefined && test(r[col]!)).length / sample.length;

  const columns = Array.from({ length: width }, (_, i) => i);
  const dateCol = columns.find((c) => share(c, (v) => parseStatementDate(v) !== null) >= 0.8);
  if (dateCol === undefined) return null;

  const numeric = columns.filter(
    (c) => c !== dateCol && share(c, (v) => v.trim() !== '' && parseZarAmount(v) !== null) >= 0.8,
  );
  if (numeric.length === 0) return null;

  let amountCol = numeric[0]!;
  if (numeric.length > 1) {
    for (const a of numeric) {
      for (const b of numeric) {
        if (a === b) continue;
        let agree = 0;
        let pairs = 0;
        for (let i = 1; i < sample.length; i++) {
          const prev = parseZarAmount(sample[i - 1]![b]);
          const cur = parseZarAmount(sample[i]![b]);
          const amt = parseZarAmount(sample[i]![a]);
          if (prev === null || cur === null || amt === null) continue;
          pairs++;
          // Statements may list newest first, so accept either direction.
          if (cur - prev === amt || prev - cur === amt) agree++;
        }
        if (pairs > 0 && agree / pairs >= 0.7) amountCol = a;
      }
    }
  }

  const textCols = columns.filter((c) => c !== dateCol && !numeric.includes(c));
  const avgLength = (c: number) => sample.reduce((n, r) => n + (r[c]?.length ?? 0), 0) / sample.length;
  const descriptionCol = textCols.sort((x, y) => avgLength(y) - avgLength(x))[0];
  if (descriptionCol === undefined) return null;

  return { date: dateCol, description: descriptionCol, amount: amountCol };
}

// ---- Row extraction -----------------------------------------------------

function amountFor(row: string[], m: ColumnMapping): number | null {
  if (m.amount !== undefined) return parseZarAmount(row[m.amount]);
  const debitRaw = m.debit !== undefined ? row[m.debit]?.trim() : '';
  const creditRaw = m.credit !== undefined ? row[m.credit]?.trim() : '';
  const debit = debitRaw ? parseZarAmount(debitRaw) : 0;
  const credit = creditRaw ? parseZarAmount(creditRaw) : 0;
  if (debit === null || credit === null) return null;
  return Math.abs(credit) - Math.abs(debit);
}

function extractRows(rows: string[][], startIndex: number, mapping: ColumnMapping): ParsedRow[] {
  const result: ParsedRow[] = [];
  for (let i = startIndex; i < rows.length; i++) {
    const row = rows[i]!;
    if (row.every((cell) => cell.trim() === '')) continue;
    const date = parseStatementDate(row[mapping.date]);
    const description = (row[mapping.description] ?? '').replace(/\s+/g, ' ').trim();
    const amountCents = amountFor(row, mapping);

    let reason: string | undefined;
    if (date === null) reason = `Unrecognised date "${row[mapping.date] ?? ''}"`;
    else if (amountCents === null) reason = 'Unrecognised amount';
    else if (amountCents === 0) reason = 'Amount is zero';
    else if (description === '') reason = 'Missing description';

    result.push({ line: i + 1, date, description, amountCents, ...(reason && { reason }) });
  }
  return result;
}

export function parseCsv(buffer: Buffer, override?: ColumnMapping): ParsedCsv {
  const text = decodeCsv(buffer);
  const delimiter = detectDelimiter(text);

  let rows: string[][];
  try {
    rows = parse(text, {
      delimiter,
      relax_column_count: true,
      relax_quotes: true,
      skip_empty_lines: true,
      trim: true,
    }) as string[][];
  } catch {
    throw new HttpError(400, 'bad_upload', 'Could not read the CSV. Check that it is a valid comma or semicolon separated file.');
  }
  if (rows.length === 0) throw new HttpError(400, 'bad_upload', 'The file has no rows');

  // Bank exports often start with account details, so look a few rows down for the header.
  let headerIndex = -1;
  let headerMapping: ColumnMapping | null = null;
  for (let i = 0; i < Math.min(HEADER_SCAN_ROWS, rows.length); i++) {
    const mapping = mappingFromHeaders(rows[i]!);
    if (mapping) {
      headerIndex = i;
      headerMapping = mapping;
      break;
    }
  }

  // With a hand-made mapping on a file whose header we didn't recognise, the
  // first row is a header if its "date" cell isn't a date but the next one is.
  if (override && headerIndex === -1 && rows.length > 1) {
    const firstIsDate = parseStatementDate(rows[0]![override.date]) !== null;
    const secondIsDate = parseStatementDate(rows[1]![override.date]) !== null;
    if (!firstIsDate && secondIsDate) headerIndex = 0;
  }

  const dataStart = headerIndex + 1;
  if (rows.length - dataStart > MAX_DATA_ROWS) {
    throw new HttpError(400, 'too_many_rows', `Files are limited to ${MAX_DATA_ROWS} transactions. Split the export into smaller date ranges.`);
  }

  const headers = headerIndex >= 0 ? rows[headerIndex]! : [];
  let mapping: ColumnMapping | null;
  let layout: string | null;

  if (override) {
    mapping = override;
    layout = 'Custom mapping';
  } else if (headerMapping) {
    mapping = headerMapping;
    layout = headerMapping.amount !== undefined ? 'Header row, single amount column' : 'Header row, separate debit and credit columns';
  } else {
    mapping = inferMapping(rows.slice(dataStart));
    layout = mapping ? 'No header row (columns inferred)' : null;
  }

  const sampleRows = rows.slice(dataStart, dataStart + 5);
  if (!mapping) return { headers, layout: null, mapping: null, rows: [], sampleRows };

  const width = Math.max(...rows.slice(dataStart, dataStart + 50).map((r) => r.length), headers.length);
  const used = [mapping.date, mapping.description, mapping.amount, mapping.debit, mapping.credit].filter(
    (c): c is number => c !== undefined,
  );
  if (used.some((c) => c >= width)) {
    throw new HttpError(400, 'bad_mapping', 'The column mapping points at a column the file does not have');
  }

  return { headers, layout, mapping, rows: extractRows(rows, dataStart, mapping), sampleRows };
}

// ---- Duplicate fingerprints ---------------------------------------------

/**
 * Fingerprint each valid row. Identical lines inside one file (two R35 coffees
 * on the same day) get different keys via an occurrence counter, while
 * re-importing an overlapping statement reproduces the same keys.
 */
export function dedupeKeys(rows: Pick<ParsedRow, 'date' | 'amountCents' | 'description'>[]): (string | null)[] {
  const seen = new Map<string, number>();
  return rows.map((r) => {
    if (r.date === null || r.amountCents === null) return null;
    const base = `${r.date}|${r.amountCents}|${normaliseDescription(r.description)}`;
    const occurrence = (seen.get(base) ?? 0) + 1;
    seen.set(base, occurrence);
    return createHash('sha256').update(`${base}|${occurrence}`).digest('hex');
  });
}
