import { Router } from 'express';
import { categorise, ruleInputSchema } from '@expense/shared';
import { z } from 'zod';
import { prisma } from '../db.js';
import { currentUserId } from '../auth/session.js';
import { notFound } from '../lib/errors.js';
import { toRule } from '../lib/mappers.js';
import { assertCategoriesOwned } from '../lib/ownership.js';

const idParam = z.object({ id: z.uuid() });

export function rulesRouter(): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const rules = await prisma.rule.findMany({
      where: { userId: currentUserId(req) },
      orderBy: [{ priority: 'asc' }, { pattern: 'asc' }],
    });
    res.json({ items: rules.map(toRule) });
  });

  router.post('/', async (req, res) => {
    const userId = currentUserId(req);
    const input = ruleInputSchema.parse(req.body);
    await assertCategoriesOwned(userId, [input.categoryId]);
    const rule = await prisma.rule.create({ data: { ...input, userId } });
    res.status(201).json(toRule(rule));
  });

  router.put('/:id', async (req, res) => {
    const userId = currentUserId(req);
    const { id } = idParam.parse(req.params);
    const input = ruleInputSchema.parse(req.body);
    await assertCategoriesOwned(userId, [input.categoryId]);
    const { count } = await prisma.rule.updateMany({ where: { id, userId }, data: input });
    if (count === 0) throw notFound('Rule');
    res.json(toRule(await prisma.rule.findUniqueOrThrow({ where: { id } })));
  });

  router.delete('/:id', async (req, res) => {
    const { id } = idParam.parse(req.params);
    const { count } = await prisma.rule.deleteMany({ where: { id, userId: currentUserId(req) } });
    if (count === 0) throw notFound('Rule');
    res.status(204).end();
  });

  /** Run the current rules over uncategorised transactions. */
  router.post('/apply', async (req, res) => {
    const userId = currentUserId(req);
    const [rules, uncategorised] = await Promise.all([
      prisma.rule.findMany({ where: { userId } }).then((rs) => rs.map(toRule)),
      prisma.transaction.findMany({ where: { userId, categoryId: null }, select: { id: true, description: true } }),
    ]);

    const byCategory = new Map<string, string[]>();
    for (const t of uncategorised) {
      const categoryId = categorise(rules, t.description);
      if (categoryId) byCategory.set(categoryId, [...(byCategory.get(categoryId) ?? []), t.id]);
    }

    await prisma.$transaction(
      [...byCategory].map(([categoryId, ids]) =>
        prisma.transaction.updateMany({ where: { userId, id: { in: ids } }, data: { categoryId } }),
      ),
    );
    const updated = [...byCategory.values()].reduce((n, ids) => n + ids.length, 0);
    res.json({ updated, remaining: uncategorised.length - updated });
  });

  return router;
}
