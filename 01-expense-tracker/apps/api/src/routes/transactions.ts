import { Router } from 'express';
import {
  categorise,
  transactionInputSchema,
  transactionQuerySchema,
  transactionUpdateSchema,
  type Paginated,
  type Transaction,
} from '@expense/shared';
import { z } from 'zod';
import { prisma } from '../db.js';
import { currentUserId } from '../auth/session.js';
import { notFound } from '../lib/errors.js';
import { monthRange, toDbDate } from '../lib/dates.js';
import { toRule, toTransaction } from '../lib/mappers.js';
import { assertCategoriesOwned } from '../lib/ownership.js';
import type { Prisma } from '../generated/prisma/client.js';

const idParam = z.object({ id: z.uuid() });

export function transactionsRouter(): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const userId = currentUserId(req);
    const q = transactionQuerySchema.parse(req.query);
    const where: Prisma.TransactionWhereInput = {
      userId,
      ...(q.month && { date: monthRange(q.month) }),
      ...(q.categoryId && { categoryId: q.categoryId === 'uncategorised' ? null : q.categoryId }),
      ...(q.search && { description: { contains: q.search, mode: 'insensitive' } }),
    };
    const [items, total] = await Promise.all([
      prisma.transaction.findMany({
        where,
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
      prisma.transaction.count({ where }),
    ]);
    const body: Paginated<Transaction> = { items: items.map(toTransaction), total, page: q.page, pageSize: q.pageSize };
    res.json(body);
  });

  router.post('/', async (req, res) => {
    const userId = currentUserId(req);
    const input = transactionInputSchema.parse(req.body);
    await assertCategoriesOwned(userId, [input.categoryId]);

    let categoryId = input.categoryId;
    if (categoryId === null) {
      const rules = (await prisma.rule.findMany({ where: { userId } })).map(toRule);
      categoryId = categorise(rules, input.description);
    }

    const created = await prisma.transaction.create({
      data: { ...input, categoryId, userId, date: toDbDate(input.date), source: 'manual' },
    });
    res.status(201).json(toTransaction(created));
  });

  router.patch('/:id', async (req, res) => {
    const userId = currentUserId(req);
    const { id } = idParam.parse(req.params);
    const input = transactionUpdateSchema.parse(req.body);
    await assertCategoriesOwned(userId, [input.categoryId]);

    const { count } = await prisma.transaction.updateMany({
      where: { id, userId },
      data: { ...input, ...(input.date && { date: toDbDate(input.date) }) },
    });
    if (count === 0) throw notFound('Transaction');
    res.json(toTransaction(await prisma.transaction.findUniqueOrThrow({ where: { id } })));
  });

  router.delete('/:id', async (req, res) => {
    const { id } = idParam.parse(req.params);
    const { count } = await prisma.transaction.deleteMany({ where: { id, userId: currentUserId(req) } });
    if (count === 0) throw notFound('Transaction');
    res.status(204).end();
  });

  return router;
}
