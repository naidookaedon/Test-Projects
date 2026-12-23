import express, { type RequestHandler } from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { config } from './config.js';
import { prisma } from './db.js';
import { authRouter } from './auth/routes.js';
import { requireAuth } from './auth/session.js';
import { errorHandler, HttpError, notFoundHandler } from './lib/errors.js';
import { categoriesRouter } from './routes/categories.js';
import { rulesRouter } from './routes/rules.js';
import { transactionsRouter } from './routes/transactions.js';
import { importsRouter } from './routes/imports.js';
import { budgetsRouter } from './routes/budgets.js';
import { dashboardRouter } from './routes/dashboard.js';

export interface AppOptions {
  logging?: boolean;
  rateLimit?: boolean;
  /** Global cap on demo accounts per hour (default 100). */
  demoPerHour?: number;
}

/**
 * Reject state-changing requests whose Origin is another site. SameSite=Lax
 * cookies already cover most CSRF cases; this closes the rest.
 */
const sameOriginWrites: RequestHandler = (req, _res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.get('origin');
  if (!origin) return next();
  const host = req.get('x-forwarded-host') ?? req.get('host');
  const allowed = config.webOrigins.includes(origin) || new URL(origin).host === host;
  next(allowed ? undefined : new HttpError(403, 'bad_origin', 'Cross-site request blocked'));
};

export function createApp(options: AppOptions = {}) {
  const app = express();
  const trustProxy = process.env['TRUST_PROXY'];
  app.set('trust proxy', trustProxy ? Number(trustProxy) : false);
  app.disable('x-powered-by');

  if (options.logging ?? true) {
    app.use(
      pinoHttp({
        autoLogging: { ignore: (req) => req.url === '/api/health' },
        // Log no headers at all, so session cookies can never reach the logs.
        serializers: {
          req: (req) => ({ id: req.id, method: req.method, url: req.url }),
          res: (res) => ({ statusCode: res.statusCode }),
        },
      }),
    );
  }
  app.use(helmet());
  app.use(cors({ origin: config.webOrigins, credentials: true }));
  app.use(express.json({ limit: '2mb' }));
  app.use(cookieParser());
  app.use(sameOriginWrites);

  app.get('/api/health', async (_req, res) => {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ status: 'ok' });
  });

  app.use('/api/auth', authRouter({ rateLimit: options.rateLimit ?? true, demoPerHour: options.demoPerHour }));
  app.use('/api/categories', requireAuth, categoriesRouter());
  app.use('/api/rules', requireAuth, rulesRouter());
  app.use('/api/transactions', requireAuth, transactionsRouter());
  app.use('/api/imports', requireAuth, importsRouter());
  app.use('/api/budgets', requireAuth, budgetsRouter());
  app.use('/api/dashboard', requireAuth, dashboardRouter());

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
