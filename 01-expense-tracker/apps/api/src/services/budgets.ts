import type { Alert, BudgetStatus } from '@expense/shared';
import { prisma } from '../db.js';
import { monthRange } from '../lib/dates.js';

export function budgetState(spentCents: number, limitCents: number, threshold: number): BudgetStatus['state'] {
  if (spentCents > limitCents) return 'over';
  if (spentCents * 100 >= limitCents * threshold) return 'warning';
  return 'ok';
}

/** Spending (as a positive number of cents) per category for one month. */
export async function spendingByCategory(userId: string, month: string): Promise<Map<string | null, number>> {
  const rows = await prisma.transaction.groupBy({
    by: ['categoryId'],
    where: { userId, date: monthRange(month), amountCents: { lt: 0 } },
    _sum: { amountCents: true },
  });
  return new Map(rows.map((r) => [r.categoryId, -(r._sum.amountCents ?? 0)]));
}

export async function budgetStatuses(userId: string, month: string): Promise<{ budgets: BudgetStatus[]; alerts: Alert[] }> {
  const [budgets, spending] = await Promise.all([
    prisma.budget.findMany({
      where: { userId, month },
      include: { category: true },
      orderBy: { category: { name: 'asc' } },
    }),
    spendingByCategory(userId, month),
  ]);

  const statuses: BudgetStatus[] = [];
  const alerts: Alert[] = [];
  for (const b of budgets) {
    const spentCents = spending.get(b.categoryId) ?? 0;
    const state = budgetState(spentCents, b.limitCents, b.alertThreshold);
    statuses.push({
      id: b.id,
      categoryId: b.categoryId,
      month: b.month,
      limitCents: b.limitCents,
      spentCents,
      alertThreshold: b.alertThreshold,
      state,
    });
    if (state !== 'ok') {
      alerts.push({
        budgetId: b.id,
        categoryId: b.categoryId,
        categoryName: b.category.name,
        state,
        spentCents,
        limitCents: b.limitCents,
        percentUsed: Math.round((spentCents / b.limitCents) * 100),
      });
    }
  }
  // Overspent budgets first, then the closest to their limit.
  alerts.sort((a, b) => (a.state === b.state ? b.percentUsed - a.percentUsed : a.state === 'over' ? -1 : 1));
  return { budgets: statuses, alerts };
}
