import { describe, expect, it } from 'vitest';
import { csvFileProblem, parseReceiptText, receiptFileProblem } from './receipt';

describe('parseReceiptText', () => {
  it('reads a typical till slip', () => {
    const text = `
      TAX INVOICE
      CHECKERS HYPER CANAL WALK
      VAT NO 4110102345
      MILK 2L              32.99
      BREAD                18.49
      SUBTOTAL            451.48
      VAT 15%              58.89
      TOTAL               R 451.48
      CASH                500.00
      CHANGE               48.52
      23/12/2026 14:02
    `;
    expect(parseReceiptText(text)).toEqual({
      merchant: 'Checkers Hyper Canal Walk',
      date: '2026-12-23',
      totalCents: 45148,
    });
  });

  it('handles comma decimals, thousands spaces and "amount due"', () => {
    const text = 'Woolworths Sandton\n2026-11-02\nItems 3\nAmount due R1 204,50\n';
    expect(parseReceiptText(text)).toMatchObject({ date: '2026-11-02', totalCents: 120450 });
  });

  it('falls back to the largest amount when no total line is found', () => {
    expect(parseReceiptText('Corner Cafe\nCoffee 35.00\nMuffin 28.50\n63.50').totalCents).toBe(6350);
  });

  it('reads month-name dates', () => {
    expect(parseReceiptText('Engen Garage\n3 Dec 2026\nTotal 812.40').date).toBe('2026-12-03');
  });

  it('returns nulls for unreadable text instead of guessing', () => {
    expect(parseReceiptText('~~ ## ..')).toEqual({ merchant: '', date: null, totalCents: null });
  });
});

describe('file checks', () => {
  const file = (name: string, type: string, size = 10) => new File([new Uint8Array(size)], name, { type });

  it('accepts receipt photos and rejects other files', () => {
    expect(receiptFileProblem(file('r.jpg', 'image/jpeg'))).toBeNull();
    expect(receiptFileProblem(file('r.pdf', 'application/pdf'))).toMatch(/photo/);
    expect(receiptFileProblem(file('r.png', 'image/png', 0))).toMatch(/empty/);
  });

  it('accepts CSV files and rejects others', () => {
    expect(csvFileProblem(file('s.csv', 'text/csv'))).toBeNull();
    expect(csvFileProblem(file('s.xlsx', 'application/vnd.openxmlformats'))).toMatch(/\.csv/);
    expect(csvFileProblem(file('s.csv', 'text/csv', 3 * 1024 * 1024))).toMatch(/2 MB/);
  });
});
