import { Router } from 'express';
import type { DashboardSummary } from '@expense/shared';
import { z } from 'zod';
import { prisma } from '../db.js';
import { currentUserId } from '../auth/session.js';
import { monthRange, previousMonths } from '../lib/dates.js';
import { budgetStatuses, spendingByCategory } from '../services/budgets.js';

const query = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM') });

export function dashboardRouter(): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const userId = currentUserId(req);
    const { month } = query.parse(req.query);
    const months = previousMonths(month, 6);

    const [categories, spending, totals, trendRows, budgetData, transactionCount] = await Promise.all([
      prisma.category.findMany({ where: { userId } }),
      spendingByCategory(userId, month),
      prisma.transaction.aggregate({
        where: { userId, date: monthRange(month) },
        _sum: { amountCents: true },
      }),
      // Income and expenses per month over the trend window, in one query.
      prisma.$queryRaw<{ month: string; income: bigint; expense: bigint }[]>`
        SELECT to_char(date, 'YYYY-MM') AS month,
               COALESCE(SUM(amount_cents) FILTER (WHERE amount_cents > 0), 0) AS income,
               COALESCE(-SUM(amount_cents) FILTER (WHERE amount_cents < 0), 0) AS expense
        FROM transactions
        WHERE user_id = ${userId}::uuid
          AND date >= ${monthRange(months[0]!).gte}
          AND date < ${monthRange(month).lt}
        GROUP BY 1`,
      budgetStatuses(userId, month),
      prisma.transaction.count({ where: { userId, date: monthRange(month) } }),
    ]);

    const byMonth = new Map(trendRows.map((r) => [r.month, r]));
    const trend = months.map((m) => ({
      month: m,
      incomeCents: Number(byMonth.get(m)?.income ?? 0),
      expenseCents: Number(byMonth.get(m)?.expense ?? 0),
    }));
    const current = trend[trend.length - 1]!;

    const categoryById = new Map(categories.map((c) => [c.id, c]));
    const byCategory = [...spending]
      .map(([categoryId, spentCents]) => {
        const c = categoryId ? categoryById.get(categoryId) : undefined;
        return {
          categoryId,
          name: c?.name ?? 'Uncategorised',
          colour: c?.colour ?? '#9ca3af',
          spentCents,
        };
      })
      .sort((a, b) => b.spentCents - a.spentCents);

    const summary: DashboardSummary = {
      month,
      incomeCents: current.incomeCents,
      expenseCents: current.expenseCents,
      netCents: totals._sum.amountCents ?? 0,
      byCategory,
      trend,
      budgets: budgetData.budgets,
      alerts: budgetData.alerts,
      transactionCount,
    };
    res.json(summary);
  });

  return router;
}
