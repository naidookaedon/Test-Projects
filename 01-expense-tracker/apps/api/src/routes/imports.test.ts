import { beforeEach, describe, expect, it } from 'vitest';
import { createCategory, csv, loggedInAgent, resetDatabase } from '../test/helpers.js';

beforeEach(resetDatabase);

const statement = csv([
  'Date,Description,Amount,Balance',
  '2026-03-01,WOOLWORTHS CAVENDISH,-450.20,9549.80',
  '2026-03-01,VIDA E CAFFE,-35.00,9514.80',
  '2026-03-01,VIDA E CAFFE,-35.00,9479.80',
  '2026-03-25,SALARY ACME,25000.00,34479.80',
  'Closing balance,,,34479.80',
]);

type Row = { status: string; suggestedCategoryId: string | null; dedupeKey: string | null };

const approve = (rows: Row[]) =>
  rows
    .filter((r) => r.status === 'new')
    .map((r) => ({ ...r, categoryId: r.suggestedCategoryId }));

describe('CSV import', () => {
  it('previews, saves only on commit, and categorises with rules', async () => {
    const { agent } = await loggedInAgent();
    const groceries = await createCategory(agent, 'Groceries');
    await agent.post('/api/rules').send({ pattern: 'woolworths', categoryId: groceries }).expect(201);

    const preview = await agent.post('/api/imports/csv/preview').attach('file', statement, 'march.csv').expect(200);
    expect(preview.body.counts).toEqual({ new: 4, duplicate: 0, invalid: 1 });
    expect(preview.body.rows[0].suggestedCategoryId).toBe(groceries);
    expect(preview.body.rows[4]).toMatchObject({ status: 'invalid', line: 6 });

    // Preview alone saves nothing.
    expect((await agent.get('/api/transactions')).body.total).toBe(0);

    const commit = await agent
      .post('/api/imports/commit')
      .send({ source: 'csv', fileName: 'march.csv', rows: approve(preview.body.rows) })
      .expect(201);
    expect(commit.body).toMatchObject({ inserted: 4, skippedDuplicates: 0 });

    const list = await agent.get('/api/transactions?month=2026-03').expect(200);
    expect(list.body.total).toBe(4);
  });

  it('flags and skips lines that were already imported', async () => {
    const { agent } = await loggedInAgent();
    const first = await agent.post('/api/imports/csv/preview').attach('file', statement, 'a.csv');
    await agent.post('/api/imports/commit').send({ source: 'csv', rows: approve(first.body.rows) }).expect(201);

    // An overlapping export: three old lines plus one new one.
    const overlap = csv([
      'Date,Description,Amount',
      '2026-03-01,VIDA E CAFFE,-35.00',
      '2026-03-01,VIDA E CAFFE,-35.00',
      '2026-03-25,SALARY ACME,25000.00',
      '2026-03-26,UBER TRIP,-89.00',
    ]);
    const second = await agent.post('/api/imports/csv/preview').attach('file', overlap, 'b.csv').expect(200);
    expect(second.body.counts).toEqual({ new: 1, duplicate: 3, invalid: 0 });
    expect(second.body.rows[0].reason).toMatch(/Already imported/);

    // Even if the client sends duplicates anyway, the database ignores them.
    const all = second.body.rows.map((r: Row) => ({ ...r, categoryId: null }));
    const commit = await agent.post('/api/imports/commit').send({ source: 'csv', rows: all }).expect(201);
    expect(commit.body).toMatchObject({ inserted: 1, skippedDuplicates: 3 });
    expect((await agent.get('/api/transactions')).body.total).toBe(5);
  });

  it('undoes an import by deleting its batch', async () => {
    const { agent } = await loggedInAgent();
    const preview = await agent.post('/api/imports/csv/preview').attach('file', statement, 'a.csv');
    const commit = await agent.post('/api/imports/commit').send({ source: 'csv', rows: approve(preview.body.rows) });
    await agent.delete(`/api/imports/${commit.body.batchId}`).expect(204);
    expect((await agent.get('/api/transactions')).body.total).toBe(0);
  });

  it('accepts a manual column mapping', async () => {
    const { agent } = await loggedInAgent();
    const odd = csv(['When,What,Rands', '2026-03-01,Thing,-10.00']);
    const auto = await agent.post('/api/imports/csv/preview').attach('file', odd, 'odd.csv').expect(200);
    expect(auto.body.mapping).toBeNull();
    expect(auto.body.sampleRows[0]).toEqual(['When', 'What', 'Rands']);

    const mapped = await agent
      .post('/api/imports/csv/preview')
      .field('mapping', JSON.stringify({ date: 0, description: 1, amount: 2 }))
      .attach('file', odd, 'odd.csv')
      .expect(200);
    expect(mapped.body.counts.new).toBe(1);
  });

  it.each([
    ['no file', null, null, /Choose a CSV file/],
    ['wrong extension', Buffer.from('x'), 'photo.png', /Upload a \.csv file/],
    ['empty file', Buffer.alloc(0), 'empty.csv', /empty/],
    ['binary content', Buffer.from([0, 1, 2, 3, 0, 0]), 'fake.csv', /doesn't look like a CSV/],
  ])('rejects %s with a clear message', async (_label, body, name, message) => {
    const { agent } = await loggedInAgent();
    const req = agent.post('/api/imports/csv/preview');
    const res = body && name ? await req.attach('file', body, name) : await req;
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(message);
  });

  it('rejects files over 2 MB', async () => {
    const { agent } = await loggedInAgent();
    const big = Buffer.alloc(2 * 1024 * 1024 + 1, 'a');
    const res = await agent.post('/api/imports/csv/preview').attach('file', big, 'big.csv');
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/too large/);
  });

  it('rejects invalid commit rows', async () => {
    const { agent } = await loggedInAgent();
    const res = await agent
      .post('/api/imports/commit')
      .send({ source: 'csv', rows: [{ date: '01/03/2026', description: 'x', amountCents: 1, categoryId: null }] });
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toBe('rows.0.date');
  });
});

describe('receipt duplicate check', () => {
  it('finds a statement line with the same amount within three days', async () => {
    const { agent } = await loggedInAgent();
    await agent
      .post('/api/transactions')
      .send({ date: '2026-03-10', description: 'CHECKERS', amountCents: -23450 })
      .expect(201);
    const near = await agent.post('/api/imports/receipt/check').send({ date: '2026-03-12', amountCents: -23450 });
    expect(near.body.possibleDuplicates).toHaveLength(1);
    const far = await agent.post('/api/imports/receipt/check').send({ date: '2026-03-20', amountCents: -23450 });
    expect(far.body.possibleDuplicates).toHaveLength(0);
  });
});
