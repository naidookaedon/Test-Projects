import { Router } from 'express';
import { budgetInputSchema } from '@expense/shared';
import { z } from 'zod';
import { prisma } from '../db.js';
import { currentUserId } from '../auth/session.js';
import { notFound } from '../lib/errors.js';
import { assertCategoriesOwned } from '../lib/ownership.js';
import { budgetStatuses } from '../services/budgets.js';

const monthQuery = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM') });

export function budgetsRouter(): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const { month } = monthQuery.parse(req.query);
    const { budgets } = await budgetStatuses(currentUserId(req), month);
    res.json({ items: budgets });
  });

  router.get('/alerts', async (req, res) => {
    const { month } = monthQuery.parse(req.query);
    const { alerts } = await budgetStatuses(currentUserId(req), month);
    res.json({ items: alerts });
  });

  /** Create or replace the budget for a category in a month. */
  router.put('/', async (req, res) => {
    const userId = currentUserId(req);
    const input = budgetInputSchema.parse(req.body);
    await assertCategoriesOwned(userId, [input.categoryId]);
    const budget = await prisma.budget.upsert({
      where: { userId_categoryId_month: { userId, categoryId: input.categoryId, month: input.month } },
      create: { ...input, userId },
      update: { limitCents: input.limitCents, alertThreshold: input.alertThreshold },
    });
    res.json({ id: budget.id });
  });

  router.delete('/:id', async (req, res) => {
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const { count } = await prisma.budget.deleteMany({ where: { id, userId: currentUserId(req) } });
    if (count === 0) throw notFound('Budget');
    res.status(204).end();
  });

  /** Copy one month's budgets into another, keeping any the target already has. */
  router.post('/copy', async (req, res) => {
    const userId = currentUserId(req);
    const { from, to } = z
      .object({ from: monthQuery.shape.month, to: monthQuery.shape.month })
      .parse(req.body);
    const source = await prisma.budget.findMany({ where: { userId, month: from } });
    const { count } = await prisma.budget.createMany({
      data: source.map((b) => ({
        userId,
        categoryId: b.categoryId,
        month: to,
        limitCents: b.limitCents,
        alertThreshold: b.alertThreshold,
      })),
      skipDuplicates: true,
    });
    res.json({ copied: count });
  });

  return router;
}
