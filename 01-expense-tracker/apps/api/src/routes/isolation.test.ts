import { beforeEach, describe, expect, it } from 'vitest';
import { createCategory, csv, loggedInAgent, resetDatabase } from '../test/helpers.js';

beforeEach(resetDatabase);

/**
 * One user must never be able to read, change or reference another user's
 * data, whether by listing, by guessing ids or by passing foreign ids in bodies.
 */
describe('per-user data isolation', () => {
  async function twoUsers() {
    const alice = await loggedInAgent('Alice');
    const bob = await loggedInAgent('Bob');
    const aliceCategory = await createCategory(alice.agent, 'Groceries');
    const txn = await alice.agent
      .post('/api/transactions')
      .send({ date: '2026-03-01', description: 'WOOLWORTHS', amountCents: -10000, categoryId: aliceCategory })
      .expect(201);
    const budget = await alice.agent
      .put('/api/budgets')
      .send({ categoryId: aliceCategory, month: '2026-03', limitCents: 50000 })
      .expect(200);
    const rule = await alice.agent
      .post('/api/rules')
      .send({ pattern: 'woolworths', categoryId: aliceCategory })
      .expect(201);
    return { alice, bob, aliceCategory, txnId: txn.body.id, budgetId: budget.body.id, ruleId: rule.body.id };
  }

  it('lists only your own records', async () => {
    const { bob } = await twoUsers();
    expect((await bob.agent.get('/api/transactions')).body.total).toBe(0);
    expect((await bob.agent.get('/api/categories')).body.items).toEqual([]);
    expect((await bob.agent.get('/api/rules')).body.items).toEqual([]);
    expect((await bob.agent.get('/api/budgets?month=2026-03')).body.items).toEqual([]);
    const dash = await bob.agent.get('/api/dashboard?month=2026-03');
    expect(dash.body.expenseCents).toBe(0);
  });

  it("returns 404 when touching another user's records by id", async () => {
    const { bob, aliceCategory, txnId, budgetId, ruleId } = await twoUsers();
    await bob.agent.patch(`/api/transactions/${txnId}`).send({ description: 'hacked' }).expect(404);
    await bob.agent.delete(`/api/transactions/${txnId}`).expect(404);
    await bob.agent.put(`/api/categories/${aliceCategory}`).send({ name: 'x', colour: '#000000' }).expect(404);
    await bob.agent.delete(`/api/categories/${aliceCategory}`).expect(404);
    await bob.agent.delete(`/api/budgets/${budgetId}`).expect(404);
    await bob.agent.delete(`/api/rules/${ruleId}`).expect(404);
  });

  it("refuses to attach another user's category", async () => {
    const { bob, aliceCategory } = await twoUsers();
    const attempts = [
      bob.agent.post('/api/transactions').send({ date: '2026-03-02', description: 'x', amountCents: -1, categoryId: aliceCategory }),
      bob.agent.post('/api/rules').send({ pattern: 'x', categoryId: aliceCategory }),
      bob.agent.put('/api/budgets').send({ categoryId: aliceCategory, month: '2026-03', limitCents: 100 }),
      bob.agent.post('/api/imports/commit').send({
        source: 'csv',
        rows: [{ date: '2026-03-02', description: 'x', amountCents: -1, categoryId: aliceCategory }],
      }),
    ];
    for (const res of await Promise.all(attempts)) {
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('invalid_category');
    }
  });

  it("does not report another user's imports as duplicates", async () => {
    const { alice, bob } = await twoUsers();
    const file = csv(['Date,Description,Amount', '2026-03-05,UBER TRIP,-95.00']);
    const preview = await alice.agent.post('/api/imports/csv/preview').attach('file', file, 'a.csv').expect(200);
    await alice.agent
      .post('/api/imports/commit')
      .send({ source: 'csv', rows: preview.body.rows.map((r: Record<string, unknown>) => ({ ...r, categoryId: null })) })
      .expect(201);

    const bobPreview = await bob.agent.post('/api/imports/csv/preview').attach('file', file, 'b.csv').expect(200);
    expect(bobPreview.body.counts).toMatchObject({ new: 1, duplicate: 0 });
  });
});
