import type { Rule } from './schemas.js';

/** Collapse whitespace and case so "WOOLWORTHS  SANDTON" matches "woolworths". */
export function normaliseDescription(description: string): string {
  return description.toLowerCase().replace(/\s+/g, ' ').trim();
}

export function ruleMatches(rule: Pick<Rule, 'pattern' | 'matchType'>, description: string): boolean {
  const text = normaliseDescription(description);
  const pattern = normaliseDescription(rule.pattern);
  switch (rule.matchType) {
    case 'contains':
      return text.includes(pattern);
    case 'starts_with':
      return text.startsWith(pattern);
    case 'equals':
      return text === pattern;
  }
}

/**
 * Pick a category for a description. Lower priority numbers win; ties go to
 * the longer (more specific) pattern so "uber eats" beats "uber".
 */
export function categorise(rules: readonly Rule[], description: string): string | null {
  const ordered = [...rules].sort(
    (a, b) => a.priority - b.priority || b.pattern.length - a.pattern.length,
  );
  return ordered.find((rule) => ruleMatches(rule, description))?.categoryId ?? null;
}
