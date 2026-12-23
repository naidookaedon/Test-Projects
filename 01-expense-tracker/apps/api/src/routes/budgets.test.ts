import { beforeEach, describe, expect, it } from 'vitest';
import { budgetState } from '../services/budgets.js';
import { createCategory, loggedInAgent, resetDatabase } from '../test/helpers.js';

beforeEach(resetDatabase);

describe('budgetState', () => {
  it.each([
    [0, 1000, 80, 'ok'],
    [799, 1000, 80, 'ok'],
    [800, 1000, 80, 'warning'],
    [1000, 1000, 80, 'warning'],
    [1001, 1000, 80, 'over'],
  ])('spent %i of %i at %i%% is %s', (spent, limit, threshold, expected) => {
    expect(budgetState(spent, limit, threshold)).toBe(expected);
  });
});

describe('budgets, alerts and dashboard', () => {
  async function setup() {
    const { agent } = await loggedInAgent();
    const food = await createCategory(agent, 'Food');
    const fun = await createCategory(agent, 'Fun');
    const salary = await createCategory(agent, 'Salary', 'income');
    const add = (date: string, description: string, amountCents: number, categoryId: string | null) =>
      agent.post('/api/transactions').send({ date, description, amountCents, categoryId }).expect(201);
    await add('2026-03-02', 'SALARY', 2_000_000, salary);
    await add('2026-03-03', 'CHECKERS', -90_000, food);
    await add('2026-03-04', 'CINEMA', -15_000, fun);
    await add('2026-03-05', 'ATM', -20_000, null);
    await add('2026-02-10', 'CHECKERS', -50_000, food);
    await agent.put('/api/budgets').send({ categoryId: food, month: '2026-03', limitCents: 100_000 }).expect(200);
    await agent.put('/api/budgets').send({ categoryId: fun, month: '2026-03', limitCents: 10_000 }).expect(200);
    return { agent, food, fun };
  }

  it('reports spend and state per budget', async () => {
    const { agent, food, fun } = await setup();
    const res = await agent.get('/api/budgets?month=2026-03').expect(200);
    const byCat = Object.fromEntries(res.body.items.map((b: { categoryId: string }) => [b.categoryId, b]));
    expect(byCat[food]).toMatchObject({ spentCents: 90_000, state: 'warning' });
    expect(byCat[fun]).toMatchObject({ spentCents: 15_000, state: 'over' });
  });

  it('orders alerts with overspent budgets first', async () => {
    const { agent } = await setup();
    const res = await agent.get('/api/budgets/alerts?month=2026-03').expect(200);
    expect(res.body.items.map((a: { categoryName: string; state: string }) => [a.categoryName, a.state])).toEqual([
      ['Fun', 'over'],
      ['Food', 'warning'],
    ]);
    expect(res.body.items[0].percentUsed).toBe(150);
  });

  it('upserts rather than duplicating a budget for the same month', async () => {
    const { agent, food } = await setup();
    await agent.put('/api/budgets').send({ categoryId: food, month: '2026-03', limitCents: 200_000 }).expect(200);
    const res = await agent.get('/api/budgets?month=2026-03');
    expect(res.body.items).toHaveLength(2);
  });

  it('copies budgets into the next month', async () => {
    const { agent } = await setup();
    const res = await agent.post('/api/budgets/copy').send({ from: '2026-03', to: '2026-04' }).expect(200);
    expect(res.body.copied).toBe(2);
    const again = await agent.post('/api/budgets/copy').send({ from: '2026-03', to: '2026-04' });
    expect(again.body.copied).toBe(0);
  });

  it('summarises the month for the dashboard', async () => {
    const { agent } = await setup();
    const res = await agent.get('/api/dashboard?month=2026-03').expect(200);
    expect(res.body).toMatchObject({
      incomeCents: 2_000_000,
      expenseCents: 125_000,
      netCents: 1_875_000,
      transactionCount: 4,
    });
    expect(res.body.byCategory.map((c: { name: string }) => c.name)).toEqual(['Food', 'Uncategorised', 'Fun']);
    expect(res.body.trend).toHaveLength(6);
    expect(res.body.trend.at(-2)).toEqual({ month: '2026-02', incomeCents: 0, expenseCents: 50_000 });
    expect(res.body.alerts).toHaveLength(2);
  });

  it('returns an empty dashboard for a new user', async () => {
    const { agent } = await loggedInAgent();
    const res = await agent.get('/api/dashboard?month=2026-03').expect(200);
    expect(res.body).toMatchObject({ incomeCents: 0, expenseCents: 0, byCategory: [], budgets: [], alerts: [] });
  });

  it('validates the month parameter', async () => {
    const { agent } = await loggedInAgent();
    await agent.get('/api/dashboard?month=2026-13').expect(400);
    await agent.get('/api/dashboard').expect(400);
  });
});

describe('transactions', () => {
  it('auto-categorises manual entries and keeps fields a PATCH leaves out', async () => {
    const { agent } = await loggedInAgent();
    const transport = await createCategory(agent, 'Transport');
    await agent.post('/api/rules').send({ pattern: 'uber', categoryId: transport }).expect(201);
    const created = await agent
      .post('/api/transactions')
      .send({ date: '2026-03-01', description: 'Uber trip', amountCents: -9000, notes: 'airport' })
      .expect(201);
    expect(created.body.categoryId).toBe(transport);

    const patched = await agent.patch(`/api/transactions/${created.body.id}`).send({ description: 'Uber to airport' });
    expect(patched.body).toMatchObject({ description: 'Uber to airport', categoryId: transport, notes: 'airport' });
  });

  it('filters by month, category and search, with pagination', async () => {
    const { agent } = await loggedInAgent();
    for (let i = 1; i <= 5; i++) {
      await agent.post('/api/transactions').send({ date: `2026-03-0${i}`, description: `Shop ${i}`, amountCents: -100 * i });
    }
    await agent.post('/api/transactions').send({ date: '2026-04-01', description: 'April', amountCents: -1 });

    const page = await agent.get('/api/transactions?month=2026-03&pageSize=2&page=2').expect(200);
    expect(page.body).toMatchObject({ total: 5, page: 2, pageSize: 2 });
    expect(page.body.items.map((t: { date: string }) => t.date)).toEqual(['2026-03-03', '2026-03-02']);

    const search = await agent.get('/api/transactions?search=shop%204');
    expect(search.body.total).toBe(1);
    const uncategorised = await agent.get('/api/transactions?categoryId=uncategorised');
    expect(uncategorised.body.total).toBe(6);
  });

  it('applies rules to uncategorised transactions on request', async () => {
    const { agent } = await loggedInAgent();
    await agent.post('/api/transactions').send({ date: '2026-03-01', description: 'NETFLIX.COM', amountCents: -19900 });
    await agent.post('/api/transactions').send({ date: '2026-03-02', description: 'Mystery', amountCents: -100 });
    const subs = await createCategory(agent, 'Subscriptions');
    await agent.post('/api/rules').send({ pattern: 'netflix', categoryId: subs }).expect(201);
    const res = await agent.post('/api/rules/apply').expect(200);
    expect(res.body).toEqual({ updated: 1, remaining: 1 });
  });

  it('keeps transactions when their category is deleted', async () => {
    const { agent } = await loggedInAgent();
    const cat = await createCategory(agent, 'Temp');
    const t = await agent.post('/api/transactions').send({ date: '2026-03-01', description: 'x', amountCents: -1, categoryId: cat });
    await agent.delete(`/api/categories/${cat}`).expect(204);
    const list = await agent.get('/api/transactions');
    expect(list.body.items[0]).toMatchObject({ id: t.body.id, categoryId: null });
  });

  it('rejects zero amounts and malformed ids', async () => {
    const { agent } = await loggedInAgent();
    await agent.post('/api/transactions').send({ date: '2026-03-01', description: 'x', amountCents: 0 }).expect(400);
    await agent.patch('/api/transactions/not-a-uuid').send({}).expect(400);
  });
});
