import { Router } from 'express';
import multer from 'multer';
import {
  categorise,
  columnMappingSchema,
  importCommitSchema,
  type CsvPreview,
  type ImportResult,
  type PreviewRow,
  type PreviewStatus,
} from '@expense/shared';
import { z } from 'zod';
import { prisma } from '../db.js';
import { currentUserId } from '../auth/session.js';
import { HttpError, notFound } from '../lib/errors.js';
import { toDbDate, fromDbDate } from '../lib/dates.js';
import { toRule } from '../lib/mappers.js';
import { assertCategoriesOwned } from '../lib/ownership.js';
import { dedupeKeys, parseCsv } from '../services/csv.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    const okName = /\.(csv|txt)$/i.test(file.originalname);
    const okType = /^(text\/|application\/(vnd\.ms-excel|csv|octet-stream))/.test(file.mimetype);
    if (okName && okType) cb(null, true);
    else cb(new HttpError(400, 'bad_upload', 'Upload a .csv file exported from your bank'));
  },
});

const receiptCheckSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  amountCents: z.number().int(),
});

export function importsRouter(): Router {
  const router = Router();

  /** Parse a statement and return rows for the user to review. Nothing is saved. */
  router.post('/csv/preview', upload.single('file'), async (req, res) => {
    const userId = currentUserId(req);
    if (!req.file) throw new HttpError(400, 'bad_upload', 'Choose a CSV file to upload');

    const override = req.body?.mapping ? columnMappingSchema.parse(JSON.parse(req.body.mapping)) : undefined;
    const parsed = parseCsv(req.file.buffer, override);
    const keys = dedupeKeys(parsed.rows);

    const [rules, existing] = await Promise.all([
      prisma.rule.findMany({ where: { userId } }).then((rs) => rs.map(toRule)),
      prisma.transaction.findMany({
        where: { userId, dedupeHash: { in: keys.filter((k): k is string => k !== null) } },
        select: { dedupeHash: true, date: true, description: true },
      }),
    ]);
    const existingByHash = new Map(existing.map((e) => [e.dedupeHash, e]));

    const rows: PreviewRow[] = parsed.rows.map((row, i) => {
      const key = keys[i] ?? null;
      const match = key ? existingByHash.get(key) : undefined;
      const status: PreviewStatus = row.reason ? 'invalid' : match ? 'duplicate' : 'new';
      return {
        line: row.line,
        date: row.date,
        description: row.description,
        amountCents: row.amountCents,
        suggestedCategoryId: status === 'invalid' ? null : categorise(rules, row.description),
        status,
        dedupeKey: key,
        ...(row.reason && { reason: row.reason }),
        ...(match && { reason: `Already imported (${fromDbDate(match.date)} ${match.description})` }),
      };
    });

    const counts = { new: 0, duplicate: 0, invalid: 0 } satisfies Record<PreviewStatus, number>;
    for (const r of rows) counts[r.status]++;

    const preview: CsvPreview = {
      detectedLayout: parsed.layout,
      headers: parsed.headers,
      mapping: parsed.mapping,
      rows,
      sampleRows: parsed.sampleRows,
      counts,
    };
    res.json(preview);
  });

  /** Save rows the user approved in the review step. */
  router.post('/commit', async (req, res) => {
    const userId = currentUserId(req);
    const input = importCommitSchema.parse(req.body);
    await assertCategoriesOwned(userId, input.rows.map((r) => r.categoryId));

    const result = await prisma.$transaction(async (tx) => {
      const batch = await tx.importBatch.create({
        data: { userId, source: input.source, fileName: input.fileName ?? null, rowCount: 0 },
      });
      const { count } = await tx.transaction.createMany({
        data: input.rows.map((r) => ({
          userId,
          importBatchId: batch.id,
          date: toDbDate(r.date),
          description: r.description,
          amountCents: r.amountCents,
          categoryId: r.categoryId,
          source: input.source,
          dedupeHash: r.dedupeKey ?? null,
        })),
        // The unique (user_id, dedupe_hash) index turns re-imported lines into no-ops.
        skipDuplicates: true,
      });
      if (count === 0) {
        await tx.importBatch.delete({ where: { id: batch.id } });
      } else {
        await tx.importBatch.update({ where: { id: batch.id }, data: { rowCount: count } });
      }
      return { batchId: count === 0 ? null : batch.id, inserted: count };
    });

    const body: ImportResult & { batchId: string | null } = {
      batchId: result.batchId,
      inserted: result.inserted,
      skippedDuplicates: input.rows.length - result.inserted,
    };
    res.status(201).json(body);
  });

  router.get('/', async (req, res) => {
    const batches = await prisma.importBatch.findMany({
      where: { userId: currentUserId(req) },
      orderBy: { createdAt: 'desc' },
      take: 20,
    });
    res.json({
      items: batches.map((b) => ({
        id: b.id,
        source: b.source,
        fileName: b.fileName,
        rowCount: b.rowCount,
        createdAt: b.createdAt.toISOString(),
      })),
    });
  });

  /** Undo an import: deleting the batch cascades to its transactions. */
  router.delete('/:id', async (req, res) => {
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const { count } = await prisma.importBatch.deleteMany({ where: { id, userId: currentUserId(req) } });
    if (count === 0) throw notFound('Import');
    res.status(204).end();
  });

  /**
   * Before saving a scanned receipt, find transactions with the same amount
   * within three days, since the bank statement may already include it.
   */
  router.post('/receipt/check', async (req, res) => {
    const userId = currentUserId(req);
    const input = receiptCheckSchema.parse(req.body);
    const day = 24 * 3600 * 1000;
    const date = toDbDate(input.date);
    const matches = await prisma.transaction.findMany({
      where: {
        userId,
        amountCents: input.amountCents,
        date: { gte: new Date(date.getTime() - 3 * day), lte: new Date(date.getTime() + 3 * day) },
      },
      take: 5,
    });
    res.json({
      possibleDuplicates: matches.map((m) => ({
        id: m.id,
        date: fromDbDate(m.date),
        description: m.description,
        amountCents: m.amountCents,
      })),
    });
  });

  return router;
}
