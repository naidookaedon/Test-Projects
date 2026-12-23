import type { Category, Rule, Transaction } from '@expense/shared';
import type * as db from '../generated/prisma/client.js';
import { fromDbDate } from './dates.js';

// Translate database rows into the API's public shapes, so internal columns
// such as userId and dedupeHash never leak into responses.

export const toCategory = (c: db.Category): Category => ({
  id: c.id,
  name: c.name,
  colour: c.colour,
  kind: c.kind,
});

export const toRule = (r: db.Rule): Rule => ({
  id: r.id,
  pattern: r.pattern,
  matchType: r.matchType,
  categoryId: r.categoryId,
  priority: r.priority,
});

export const toTransaction = (t: db.Transaction): Transaction => ({
  id: t.id,
  date: fromDbDate(t.date),
  description: t.description,
  amountCents: t.amountCents,
  categoryId: t.categoryId,
  notes: t.notes,
  source: t.source,
});
