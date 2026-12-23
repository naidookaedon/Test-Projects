import type { CookieOptions, RequestHandler, Response } from 'express';
import { SignJWT, jwtVerify } from 'jose';
import { config } from '../config.js';
import { HttpError } from '../lib/errors.js';

export const SESSION_COOKIE = 'session';

export interface SessionUser {
  id: string;
  isDemo: boolean;
}

declare global {
  namespace Express {
    interface Request {
      user?: SessionUser;
    }
  }
}

const secret = new TextEncoder().encode(config.jwtSecret);

const cookieOptions = (maxAgeMs: number): CookieOptions => ({
  httpOnly: true,
  // The web app reaches the API through a same-origin rewrite, so Lax is
  // enough and also blocks cross-site form posts carrying the cookie.
  sameSite: 'lax',
  secure: config.isProduction,
  path: '/',
  maxAge: maxAgeMs,
});

export async function startSession(res: Response, user: SessionUser, ttlHours?: number): Promise<void> {
  const hours = ttlHours ?? config.sessionDays * 24;
  const token = await new SignJWT({ demo: user.isDemo })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(user.id)
    .setIssuedAt()
    .setExpirationTime(`${hours}h`)
    .sign(secret);
  res.cookie(SESSION_COOKIE, token, cookieOptions(hours * 3600 * 1000));
}

export function endSession(res: Response): void {
  res.clearCookie(SESSION_COOKIE, { ...cookieOptions(0), maxAge: undefined });
}

export async function readSession(token: string | undefined): Promise<SessionUser | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret, { algorithms: ['HS256'] });
    if (typeof payload.sub !== 'string') return null;
    return { id: payload.sub, isDemo: payload['demo'] === true };
  } catch {
    return null;
  }
}

export const requireAuth: RequestHandler = async (req, _res, next) => {
  const user = await readSession(req.cookies?.[SESSION_COOKIE]);
  if (!user) return next(new HttpError(401, 'unauthenticated', 'Please log in'));
  req.user = user;
  next();
};

/** The authenticated user's id. Only call behind requireAuth. */
export function currentUserId(req: Express.Request): string {
  if (!req.user) throw new HttpError(401, 'unauthenticated', 'Please log in');
  return req.user.id;
}
