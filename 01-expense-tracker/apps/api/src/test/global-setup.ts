import { execSync } from 'node:child_process';
import pg from 'pg';

/** Create the test database if needed and bring it up to the latest migration. */
export default async function setup() {
  const url = new URL(
    process.env['TEST_DATABASE_URL'] ?? 'postgresql://postgres:postgres@localhost:5432/expenses_test',
  );
  const dbName = url.pathname.slice(1);
  const adminUrl = new URL(url);
  adminUrl.pathname = '/postgres';

  const client = new pg.Client({ connectionString: adminUrl.toString() });
  await client.connect();
  const { rowCount } = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
  if (rowCount === 0) await client.query(`CREATE DATABASE "${dbName.replace(/"/g, '')}"`);
  await client.end();

  execSync('npx prisma migrate deploy', {
    env: { ...process.env, DATABASE_URL: url.toString() },
    stdio: 'pipe',
  });
}
