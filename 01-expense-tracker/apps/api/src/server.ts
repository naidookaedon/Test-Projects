import { createApp } from './app.js';
import { config } from './config.js';
import { prisma } from './db.js';
import { deleteExpiredDemoUsers } from './services/demo.js';

const app = createApp();

const server = app.listen(config.port, () => {
  console.log(`API listening on http://localhost:${config.port}`);
});

// Clear out expired demo accounts at startup and hourly while running.
const sweep = () =>
  deleteExpiredDemoUsers(new Date())
    .then((n) => n > 0 && console.log(`Deleted ${n} expired demo account(s)`))
    .catch((err) => console.error('Demo cleanup failed', err));
void sweep();
const timer = setInterval(sweep, 60 * 60 * 1000);
timer.unref();

const shutdown = () => {
  server.close(() => void prisma.$disconnect().then(() => process.exit(0)));
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
