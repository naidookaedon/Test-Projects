import { describe, expect, it } from 'vitest';
import { decodeCsv, dedupeKeys, detectDelimiter, inferMapping, parseCsv } from './csv.js';
import { HttpError } from '../lib/errors.js';

const file = (lines: string[]) => Buffer.from(lines.join('\r\n'), 'utf8');

describe('decodeCsv', () => {
  it('strips a UTF-8 byte order mark', () => {
    expect(decodeCsv(Buffer.from('﻿Date,Amount', 'utf8'))).toBe('Date,Amount');
  });

  it('decodes UTF-16 LE files saved by Excel', () => {
    const body = Buffer.from('Date,Amount', 'utf16le');
    expect(decodeCsv(Buffer.concat([Buffer.from([0xff, 0xfe]), body]))).toBe('Date,Amount');
  });

  it('rejects empty and binary files', () => {
    expect(() => decodeCsv(Buffer.alloc(0))).toThrow(HttpError);
    expect(() => decodeCsv(Buffer.from('   \n  '))).toThrow(/empty/);
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
    expect(() => decodeCsv(png)).toThrow(/doesn't look like a CSV/);
  });
});

describe('detectDelimiter', () => {
  it.each([
    ['Date,Description,Amount\n2026-01-01,A,1', ','],
    ['Date;Description;Amount\n01/01/2026;A;1,50', ';'],
    ['Date\tDescription\tAmount\n2026-01-01\tA\t1', '\t'],
    ['Date|Description|Amount\n2026-01-01|A|1', '|'],
  ])('detects the delimiter in %j', (text, expected) => {
    expect(detectDelimiter(text)).toBe(expected);
  });
});

describe('parseCsv', () => {
  it('reads a single signed amount column', () => {
    const parsed = parseCsv(
      file(['Date,Description,Amount,Balance', '2026-03-01,WOOLWORTHS,-450.20,1000.00', '2026-03-02,SALARY,25000.00,26000.00']),
    );
    expect(parsed.layout).toBe('Header row, single amount column');
    expect(parsed.rows.map((r) => [r.date, r.description, r.amountCents])).toEqual([
      ['2026-03-01', 'WOOLWORTHS', -45020],
      ['2026-03-02', 'SALARY', 2500000],
    ]);
  });

  it('skips preamble lines before the header', () => {
    const parsed = parseCsv(
      file([
        'ACCOUNT TRANSACTIONS',
        'Account Number,62000000000',
        'Statement Period,01 Mar 2026 - 31 Mar 2026',
        '',
        'Transaction Date,Details,Amount',
        '05/03/2026,ENGEN SEA POINT,-812.40',
      ]),
    );
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]).toMatchObject({ line: 5, date: '2026-03-05', amountCents: -81240 });
  });

  it('combines separate debit and credit columns', () => {
    const parsed = parseCsv(
      file([
        'Posting Date;Description;Debit;Credit;Balance',
        '03/03/2026;UBER TRIP;125,50;;874,50',
        '04/03/2026;REFUND;;99,00;973,50',
      ]),
    );
    expect(parsed.layout).toBe('Header row, separate debit and credit columns');
    expect(parsed.rows.map((r) => r.amountCents)).toEqual([-12550, 9900]);
  });

  it('infers columns in a headerless file and tells amount from balance', () => {
    const parsed = parseCsv(
      file([
        '2026/03/01,1000.00,-200.00,CHECKERS HYPER',
        '2026/03/02,900.00,-100.00,UBER TRIP',
        '2026/03/03,5900.00,5000.00,SALARY',
        '2026/03/04,5850.00,-50.00,VIDA E CAFFE',
      ]),
    );
    expect(parsed.layout).toBe('No header row (columns inferred)');
    expect(parsed.mapping).toEqual({ date: 0, description: 3, amount: 2 });
    expect(parsed.rows[2]).toMatchObject({ description: 'SALARY', amountCents: 500000 });
  });

  it('marks unparseable rows invalid with a reason instead of failing the file', () => {
    const parsed = parseCsv(
      file(['Date,Description,Amount', 'not a date,X,1.00', '2026-03-01,,1.00', '2026-03-01,Y,abc', '2026-03-01,Z,0']),
    );
    expect(parsed.rows.map((r) => r.reason)).toEqual([
      'Unrecognised date "not a date"',
      'Missing description',
      'Unrecognised amount',
      'Amount is zero',
    ]);
  });

  it('returns no mapping when columns cannot be identified', () => {
    const parsed = parseCsv(file(['foo,bar', 'hello,world']));
    expect(parsed.mapping).toBeNull();
    expect(parsed.rows).toEqual([]);
  });

  it('applies a user-supplied mapping', () => {
    const parsed = parseCsv(file(['When,What,Value', '2026-03-01,Thing,-10']), {
      date: 0,
      description: 1,
      amount: 2,
    });
    expect(parsed.layout).toBe('Custom mapping');
    expect(parsed.rows[0]?.amountCents).toBe(-1000);
  });

  it('rejects a mapping that points past the last column', () => {
    expect(() => parseCsv(file(['a,b', '2026-03-01,x']), { date: 0, description: 1, amount: 7 })).toThrow(/column/);
  });
});

describe('inferMapping', () => {
  it('returns null without a date column', () => {
    expect(inferMapping([['a', '1'], ['b', '2']])).toBeNull();
  });
});

describe('dedupeKeys', () => {
  const row = { date: '2026-03-01', amountCents: -3500, description: 'VIDA E CAFFE' };

  it('gives identical lines in one file different keys', () => {
    const [a, b] = dedupeKeys([row, row]);
    expect(a).not.toBe(b);
  });

  it('reproduces the same keys when an overlapping file is imported again', () => {
    const first = dedupeKeys([row, row, { ...row, amountCents: -100 }]);
    const again = dedupeKeys([row, row]);
    expect(again).toEqual(first.slice(0, 2));
  });

  it('ignores case and spacing differences in the description', () => {
    const [a] = dedupeKeys([row]);
    const [b] = dedupeKeys([{ ...row, description: 'vida  e caffe' }]);
    expect(a).toBe(b);
  });

  it('returns null for invalid rows', () => {
    expect(dedupeKeys([{ ...row, date: null }])).toEqual([null]);
  });
});
