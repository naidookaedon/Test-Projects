import { Router } from 'express';
import { categoryInputSchema } from '@expense/shared';
import { z } from 'zod';
import { prisma } from '../db.js';
import { currentUserId } from '../auth/session.js';
import { notFound } from '../lib/errors.js';
import { toCategory } from '../lib/mappers.js';

const idParam = z.object({ id: z.uuid() });

export function categoriesRouter(): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const categories = await prisma.category.findMany({
      where: { userId: currentUserId(req) },
      orderBy: [{ kind: 'asc' }, { name: 'asc' }],
    });
    res.json({ items: categories.map(toCategory) });
  });

  router.post('/', async (req, res) => {
    const input = categoryInputSchema.parse(req.body);
    const category = await prisma.category.create({ data: { ...input, userId: currentUserId(req) } });
    res.status(201).json(toCategory(category));
  });

  router.put('/:id', async (req, res) => {
    const { id } = idParam.parse(req.params);
    const input = categoryInputSchema.parse(req.body);
    const { count } = await prisma.category.updateMany({ where: { id, userId: currentUserId(req) }, data: input });
    if (count === 0) throw notFound('Category');
    res.json(toCategory(await prisma.category.findUniqueOrThrow({ where: { id } })));
  });

  // Transactions keep existing with no category; rules and budgets for it are removed.
  router.delete('/:id', async (req, res) => {
    const { id } = idParam.parse(req.params);
    const { count } = await prisma.category.deleteMany({ where: { id, userId: currentUserId(req) } });
    if (count === 0) throw notFound('Category');
    res.status(204).end();
  });

  return router;
}
