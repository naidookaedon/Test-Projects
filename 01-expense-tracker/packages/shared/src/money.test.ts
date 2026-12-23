import { describe, expect, it } from 'vitest';
import { formatZar, parseZarAmount } from './money.js';

describe('parseZarAmount', () => {
  it.each([
    ['123.45', 12345],
    ['-123.45', -12345],
    ['R 1 234,56', 123456],
    ['R1,234.56', 123456],
    ['1.234,56', 123456],
    ['1 234.5', 123450],
    ['(45.00)', -4500],
    ['45.00 DR', -4500],
    ['45.00CR', 4500],
    ['-R 99,99', -9999],
    ['12,5', 1250],
    ['1,234', 123400],
    ['1.234.567', 123456700],
    [' R 1 000,00', 100000],
    ['+250', 25000],
  ])('parses %j as %i cents', (input, expected) => {
    expect(parseZarAmount(input)).toBe(expected);
  });

  it('accepts numbers', () => {
    expect(parseZarAmount(19.99)).toBe(1999);
  });

  it.each(['', '   ', 'abc', 'R', '12a', '--5', null, undefined, Number.NaN])(
    'rejects %j',
    (input) => {
      expect(parseZarAmount(input as string)).toBeNull();
    },
  );
});

describe('formatZar', () => {
  it('formats cents as rand with two decimals', () => {
    const text = formatZar(123456).replace(/[  ]/g, ' ');
    expect(text).toMatch(/^R\s?1 234,56$/);
  });

  it('formats negatives', () => {
    expect(formatZar(-500).replace(/[  ]/g, ' ')).toMatch(/-\s?R\s?5,00|R\s?-5,00/);
  });
});
