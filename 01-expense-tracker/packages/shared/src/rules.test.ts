import { describe, expect, it } from 'vitest';
import { categorise, ruleMatches } from './rules.js';
import type { Rule } from './schemas.js';

const rule = (overrides: Partial<Rule>): Rule => ({
  id: crypto.randomUUID(),
  pattern: 'woolworths',
  matchType: 'contains',
  categoryId: 'groceries',
  priority: 100,
  ...overrides,
});

describe('ruleMatches', () => {
  it('ignores case and repeated whitespace', () => {
    expect(ruleMatches(rule({}), 'POS PURCHASE WOOLWORTHS   SANDTON')).toBe(true);
  });

  it('supports starts_with and equals', () => {
    expect(ruleMatches(rule({ matchType: 'starts_with', pattern: 'uber' }), 'Uber trip')).toBe(true);
    expect(ruleMatches(rule({ matchType: 'starts_with', pattern: 'uber' }), 'Paid Uber')).toBe(false);
    expect(ruleMatches(rule({ matchType: 'equals', pattern: 'netflix' }), 'NETFLIX')).toBe(true);
    expect(ruleMatches(rule({ matchType: 'equals', pattern: 'netflix' }), 'NETFLIX.COM')).toBe(false);
  });
});

describe('categorise', () => {
  it('returns null when nothing matches', () => {
    expect(categorise([rule({})], 'Shell garage')).toBeNull();
  });

  it('prefers lower priority numbers', () => {
    const rules = [
      rule({ pattern: 'uber', categoryId: 'transport', priority: 50 }),
      rule({ pattern: 'uber eats', categoryId: 'takeaways', priority: 100 }),
    ];
    expect(categorise(rules, 'UBER EATS ORDER')).toBe('transport');
  });

  it('breaks priority ties with the more specific pattern', () => {
    const rules = [
      rule({ pattern: 'uber', categoryId: 'transport' }),
      rule({ pattern: 'uber eats', categoryId: 'takeaways' }),
    ];
    expect(categorise(rules, 'UBER EATS ORDER')).toBe('takeaways');
    expect(categorise(rules, 'UBER TRIP')).toBe('transport');
  });
});
