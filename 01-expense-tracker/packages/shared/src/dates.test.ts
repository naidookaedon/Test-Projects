import { describe, expect, it } from 'vitest';
import { parseStatementDate } from './dates.js';

describe('parseStatementDate', () => {
  it.each([
    ['2026-04-03', '2026-04-03'],
    ['2026/04/03', '2026-04-03'],
    ['20260403', '2026-04-03'],
    ['03/04/2026', '2026-04-03'],
    ['3/4/2026', '2026-04-03'],
    ['03-04-26', '2026-04-03'],
    ['03.04.2026', '2026-04-03'],
    ['3 Apr 2026', '2026-04-03'],
    ['03 April 2026', '2026-04-03'],
    ['3-Sep-2026', '2026-09-03'],
    ['Apr 3, 2026', '2026-04-03'],
    ['2026-04-03T10:15:00', '2026-04-03'],
    ['03/04/2026 14:22', '2026-04-03'],
  ])('parses %j', (input, expected) => {
    expect(parseStatementDate(input)).toBe(expected);
  });

  it.each(['', 'yesterday', '31/02/2026', '2026-13-01', '00/01/2026', '3 Foo 2026'])(
    'rejects %j',
    (input) => {
      expect(parseStatementDate(input)).toBeNull();
    },
  );
});
