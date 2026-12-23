import { Router } from 'express';
import argon2 from 'argon2';
import { rateLimit } from 'express-rate-limit';
import { loginSchema, registerSchema, type User } from '@expense/shared';
import { prisma } from '../db.js';
import { config } from '../config.js';
import { HttpError } from '../lib/errors.js';
import { createDemoUser } from '../services/demo.js';
import { endSession, readSession, SESSION_COOKIE, startSession } from './session.js';

// Hash used when the email doesn't exist, so a failed lookup takes as long as
// a wrong password and response timing doesn't reveal which emails exist.
const dummyHash = argon2.hash('not-a-real-password');

const toUser = (u: { id: string; email: string; name: string; isDemo: boolean }): User => ({
  id: u.id,
  email: u.email,
  name: u.name,
  isDemo: u.isDemo,
});

export function authRouter(options: { rateLimit: boolean; demoPerHour?: number }): Router {
  const router = Router();

  const credentialLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: options.rateLimit ? 20 : Number.MAX_SAFE_INTEGER,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: { code: 'rate_limited', message: 'Too many attempts. Try again in a few minutes.' } },
  });

  // The per-IP limits above trust X-Forwarded-For, which a caller hitting the
  // API host directly can forge. These two don't depend on the client IP.

  /** Failed logins per email address, so one account can't be brute-forced from many IPs. */
  const perAccountLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: options.rateLimit ? 10 : Number.MAX_SAFE_INTEGER,
    keyGenerator: (req) => `login:${String(req.body?.email ?? '').trim().toLowerCase()}`,
    skipSuccessfulRequests: true,
    standardHeaders: false,
    legacyHeaders: false,
    message: { error: { code: 'rate_limited', message: 'Too many failed attempts for this account. Try again in 15 minutes.' } },
  });

  const demoLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: options.rateLimit ? 10 : Number.MAX_SAFE_INTEGER,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: { code: 'rate_limited', message: 'Too many demo sessions from this network. Try again later.' } },
  });

  /** A ceiling on demo accounts across everyone, which keeps the free database within its storage. */
  const demoGlobalLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: options.rateLimit ? (options.demoPerHour ?? 100) : Number.MAX_SAFE_INTEGER,
    keyGenerator: () => 'demo:all',
    standardHeaders: false,
    legacyHeaders: false,
    message: { error: { code: 'rate_limited', message: 'The demo is busy right now. Please try again later.' } },
  });

  router.post('/register', credentialLimiter, async (req, res) => {
    const input = registerSchema.parse(req.body);
    const existing = await prisma.user.findUnique({ where: { email: input.email } });
    if (existing) throw new HttpError(409, 'email_taken', 'An account with that email already exists');

    const user = await prisma.user.create({
      data: {
        email: input.email,
        name: input.name,
        passwordHash: await argon2.hash(input.password),
      },
    });
    await startSession(res, { id: user.id, isDemo: false });
    res.status(201).json({ user: toUser(user) });
  });

  router.post('/login', credentialLimiter, perAccountLimiter, async (req, res) => {
    const input = loginSchema.parse(req.body);
    const found = await prisma.user.findUnique({ where: { email: input.email } });
    // Demo accounts have no usable password, so treat them as unknown.
    const user = found && !found.isDemo ? found : null;
    const valid = user
      ? await argon2.verify(user.passwordHash, input.password)
      : (await argon2.verify(await dummyHash, input.password), false);
    if (!user || !valid) {
      throw new HttpError(401, 'invalid_credentials', 'Email or password is incorrect');
    }
    await startSession(res, { id: user.id, isDemo: false });
    res.json({ user: toUser(user) });
  });

  router.post('/demo', demoLimiter, demoGlobalLimiter, async (_req, res) => {
    const user = await createDemoUser(new Date());
    await startSession(res, { id: user.id, isDemo: true }, config.demoTtlHours);
    res.status(201).json({ user: toUser(user) });
  });

  router.post('/logout', (_req, res) => {
    endSession(res);
    res.status(204).end();
  });

  // Answers 200 with user: null when logged out, so checking the session on
  // page load isn't reported as a failed request.
  router.get('/me', async (req, res) => {
    const session = await readSession(req.cookies?.[SESSION_COOKIE]);
    const user = session ? await prisma.user.findUnique({ where: { id: session.id } }) : null;
    if (session && !user) endSession(res);
    res.json({ user: user ? toUser(user) : null });
  });

  return router;
}
