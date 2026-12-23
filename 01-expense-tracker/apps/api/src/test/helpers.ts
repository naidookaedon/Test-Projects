import request from 'supertest';
import { createApp } from '../app.js';
import { prisma } from '../db.js';

export const app = createApp({ logging: false, rateLimit: false });

export async function resetDatabase(): Promise<void> {
  await prisma.$executeRawUnsafe(
    'TRUNCATE users, categories, rules, transactions, import_batches, budgets RESTART IDENTITY CASCADE',
  );
}

let counter = 0;

/** A supertest agent that keeps the session cookie, logged in as a fresh user. */
export async function loggedInAgent(name = 'Test User') {
  const agent = request.agent(app);
  const email = `user${++counter}-${Date.now()}@example.com`;
  const res = await agent.post('/api/auth/register').send({ email, password: 'correct horse battery', name });
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { agent, user: res.body.user as { id: string; email: string } };
}

export async function createCategory(
  agent: ReturnType<typeof request.agent>,
  name: string,
  kind: 'expense' | 'income' = 'expense',
): Promise<string> {
  const res = await agent.post('/api/categories').send({ name, colour: '#123456', kind });
  if (res.status !== 201) throw new Error(`category failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.id;
}

export const csv = (lines: string[]) => Buffer.from(lines.join('\r\n'), 'utf8');
