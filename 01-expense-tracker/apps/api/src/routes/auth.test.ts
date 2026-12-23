import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { prisma } from '../db.js';
import { app, loggedInAgent, resetDatabase } from '../test/helpers.js';

beforeEach(resetDatabase);

const credentials = { email: 'Thandi@Example.com', password: 'correct horse battery', name: 'Thandi' };

describe('auth', () => {
  it('registers, reads the session, logs out', async () => {
    const agent = request.agent(app);
    const reg = await agent.post('/api/auth/register').send(credentials);
    expect(reg.status).toBe(201);
    expect(reg.body.user).toMatchObject({ email: 'thandi@example.com', name: 'Thandi', isDemo: false });
    expect(reg.headers['set-cookie']?.[0]).toMatch(/session=.*HttpOnly.*SameSite=Lax/i);

    const me = await agent.get('/api/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe('thandi@example.com');

    await agent.post('/api/auth/logout').expect(204);
    expect((await agent.get('/api/auth/me').expect(200)).body.user).toBeNull();
  });

  it('never stores the plain password', async () => {
    await request(app).post('/api/auth/register').send(credentials).expect(201);
    const user = await prisma.user.findUniqueOrThrow({ where: { email: 'thandi@example.com' } });
    expect(user.passwordHash).toMatch(/^\$argon2id\$/);
    expect(user.passwordHash).not.toContain(credentials.password);
  });

  it('logs in with the right password only', async () => {
    await request(app).post('/api/auth/register').send(credentials).expect(201);
    const wrong = await request(app).post('/api/auth/login').send({ ...credentials, password: 'nope nope nope' });
    expect(wrong.status).toBe(401);
    expect(wrong.body.error.code).toBe('invalid_credentials');

    const unknown = await request(app).post('/api/auth/login').send({ ...credentials, email: 'nobody@example.com' });
    expect(unknown.status).toBe(401);
    expect(unknown.body.error.message).toBe(wrong.body.error.message);

    await request(app).post('/api/auth/login').send(credentials).expect(200);
  });

  it('rejects duplicate emails and weak input', async () => {
    await request(app).post('/api/auth/register').send(credentials).expect(201);
    const dup = await request(app).post('/api/auth/register').send(credentials);
    expect(dup.status).toBe(409);

    const weak = await request(app).post('/api/auth/register').send({ ...credentials, email: 'a@b.co', password: 'short' });
    expect(weak.status).toBe(400);
    expect(weak.body.error.code).toBe('validation_error');
  });

  it('rejects tampered or missing session cookies', async () => {
    await request(app).get('/api/transactions').expect(401);
    await request(app).get('/api/transactions').set('Cookie', 'session=not.a.jwt').expect(401);
  });

  it('blocks cross-site writes', async () => {
    const { agent } = await loggedInAgent();
    const res = await agent
      .post('/api/categories')
      .set('Origin', 'https://evil.example')
      .send({ name: 'X', colour: '#000000' });
    expect(res.status).toBe(403);
  });

  it('rate limits repeated login attempts', async () => {
    const limited = createApp({ logging: false, rateLimit: true });
    let last = 0;
    for (let i = 0; i < 21; i++) {
      last = (await request(limited).post('/api/auth/login').send({ email: 'x@example.com', password: 'y' })).status;
    }
    expect(last).toBe(429);
  });
});

describe('limits that do not depend on the client IP', () => {
  it('locks an account after 10 failed logins, whatever the source IP', async () => {
    const limited = createApp({ logging: false, rateLimit: true });
    await request(limited).post('/api/auth/register').send(credentials).expect(201);
    for (let i = 0; i < 10; i++) {
      await request(limited).post('/api/auth/login').send({ ...credentials, password: 'wrong password' }).expect(401);
    }
    const blocked = await request(limited).post('/api/auth/login').send(credentials);
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.message).toMatch(/this account/);
    // Other accounts are unaffected.
    await request(limited).post('/api/auth/login').send({ ...credentials, email: 'other@example.com' }).expect(401);
  });

  it('caps demo accounts across all visitors', async () => {
    const limited = createApp({ logging: false, rateLimit: true, demoPerHour: 2 });
    await request(limited).post('/api/auth/demo').expect(201);
    await request(limited).post('/api/auth/demo').expect(201);
    const busy = await request(limited).post('/api/auth/demo');
    expect(busy.status).toBe(429);
    expect(busy.body.error.message).toMatch(/demo is busy/);
  });
});

describe('demo login', () => {
  it('creates an isolated, seeded account per visitor', async () => {
    const a = request.agent(app);
    const b = request.agent(app);
    const resA = await a.post('/api/auth/demo').expect(201);
    const resB = await b.post('/api/auth/demo').expect(201);
    expect(resA.body.user.isDemo).toBe(true);
    expect(resA.body.user.id).not.toBe(resB.body.user.id);

    const txns = await a.get('/api/transactions?pageSize=200').expect(200);
    expect(txns.body.total).toBeGreaterThan(100);
    const cats = await a.get('/api/categories').expect(200);
    expect(cats.body.items.length).toBe(8);

    const month = new Date().toISOString().slice(0, 7);
    const dash = await a.get(`/api/dashboard?month=${month}`).expect(200);
    const states = dash.body.budgets.map((x: { state: string }) => x.state);
    expect(states).toContain('over');
    expect(states).toContain('warning');
  });

  it('cannot be logged into with a password', async () => {
    const res = await request(app).post('/api/auth/demo').expect(201);
    const login = await request(app).post('/api/auth/login').send({ email: res.body.user.email, password: '!demo' });
    expect(login.status).toBe(401);
  });

  it('deletes demo accounts older than a day', async () => {
    const res = await request(app).post('/api/auth/demo').expect(201);
    await prisma.user.update({
      where: { id: res.body.user.id },
      data: { createdAt: new Date(Date.now() - 25 * 3600 * 1000) },
    });
    await request(app).post('/api/auth/demo').expect(201);
    expect(await prisma.user.findUnique({ where: { id: res.body.user.id } })).toBeNull();
    expect(await prisma.transaction.count({ where: { userId: res.body.user.id } })).toBe(0);
  });
});
