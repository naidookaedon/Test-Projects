# Rand Budget: expense and budget tracker

A full-stack TypeScript app for tracking spending in rand. You can import bank statement CSVs in any layout, scan receipts with OCR that runs in the browser, and set monthly budgets that warn you before you overspend.

**Live demo:** https://rand-budget.vercel.app. Click **Try the demo** for a private account with six months of sample data. No sign-up is needed.

> The API runs on a free Render instance that sleeps after 15 minutes without traffic. If it's asleep, the first request can take up to a minute, and the app shows a "waking the demo server" notice while it waits.

![Dashboard](docs/screenshots/dashboard.png)

| Import review with duplicate detection | Receipt OCR review |
| --- | --- |
| ![CSV import review](docs/screenshots/csv-import-review.png) | ![Receipt OCR](docs/screenshots/receipt-ocr.png) |

| Budgets | Mobile |
| --- | --- |
| ![Budgets](docs/screenshots/budgets.png) | ![Mobile dashboard](docs/screenshots/mobile-dashboard.png) |

All screenshots were taken from the live deployment.

## Features

- **Bank CSV import with a review step.** The importer handles comma, semicolon, tab and pipe delimiters, UTF-8 and UTF-16 files, bank preamble lines above the header, single signed-amount columns or separate debit/credit columns, South African number formats (`R 1 234,56`, `45.00 DR`) and day-first dates. If it can't identify the columns, you map them by hand. Nothing is saved until you approve the rows.
- **Duplicate detection.** Each statement line gets a fingerprint, and a unique database index rejects lines that were already imported, so overlapping exports are safe. Two identical purchases on the same day are kept, because the fingerprint includes an occurrence count.
- **Receipt scanning.** Tesseract.js reads the photo on your device, so the image is never uploaded. A parser suggests the merchant, date and total, which you confirm before saving. The app also warns you if a transaction with the same amount already exists within three days.
- **Categories and auto-categorisation rules.** Rules match on *contains*, *starts with* or *equals*, and the more specific pattern wins (so "uber eats" beats "uber"). Rules can be re-applied to uncategorised transactions.
- **Monthly budgets and alerts.** Each budget has a warning threshold. The dashboard, budgets page and navigation badge show alerts, and each budget's state always has an icon and a text label as well as a colour.
- **Dashboard.** Shows money in, money out and net for the month, spending by category, a six-month income-against-expenses chart, and budget progress. Every chart has a table view.
- **Undo an import.** Deleting an import batch removes all of its transactions.
- **Authentication and data isolation.** See [Security](#security).

## Tech stack

| Layer | Choice |
| --- | --- |
| Frontend | React 19, TypeScript, Vite, TanStack Query, React Router, Tailwind CSS, Recharts, Tesseract.js |
| Backend | Node 24, Express 5, TypeScript, Zod, Prisma 7 with the `pg` driver adapter |
| Database | PostgreSQL 16 (Neon in production, Docker locally) |
| Testing | Vitest, Supertest, Testing Library, MSW, Playwright |
| CI/CD | GitHub Actions; Vercel (web) and Render (API) deploy from `main` |

## Architecture

```mermaid
flowchart LR
  B[Browser<br/>React SPA + Tesseract.js OCR] -->|static files| V[Vercel CDN]
  B -->|/api/* same origin| V
  V -->|rewrite| R[Express API<br/>Render free tier]
  R -->|Prisma + pg| N[(Postgres<br/>Neon free tier)]
```

```
01-expense-tracker/
├── packages/shared   Zod schemas (the API contract), ZAR money and date parsing, rule matching
├── apps/api          Express API, Prisma schema and migrations, integration tests
├── apps/web          React app and component tests
└── e2e               Playwright tests against the production build
```

**Request flow.** The browser only ever calls its own origin. Vercel rewrites `/api/*` to the Render service, so the session cookie is first-party (`SameSite=Lax`, `HttpOnly`, `Secure`). This avoids the third-party cookie blocking in Safari and Chrome that would break a direct cross-site call.

**Data model.** The tables are `users`, `categories`, `rules`, `transactions`, `import_batches` and `budgets`. Every user-owned row has a `user_id`, and foreign keys cascade from `users`. Money is stored as integer cents. Key constraints:

- `transactions (user_id, dedupe_hash)` is unique, which is how re-imported lines are rejected.
- `budgets (user_id, category_id, month)` is unique.

Indexes on `(user_id, date)` and `(user_id, category_id)` support the dashboard queries.

**State management.** Server state lives in TanStack Query, with query keys grouped so that one mutation invalidates everything it affects. Changing a transaction's category updates the row immediately and rolls back if the server rejects it. The only client-side state is the selected month (a small context) and per-screen form state.

## Security

- Passwords are hashed with argon2id. Logins for unknown emails take as long as wrong passwords, so response timing doesn't reveal which accounts exist.
- Sessions are HS256 JWTs in an `HttpOnly`, `Secure`, `SameSite=Lax` cookie. State-changing requests from another origin are rejected.
- Every query is scoped to the session user. When a request references a category by ID (in a body or a URL), the API checks that it belongs to the caller. `isolation.test.ts` tests listing, guessing IDs, and passing another user's IDs.
- Rate limits:
  - 20 login attempts per IP per 15 minutes.
  - 10 failed logins per account per 15 minutes.
  - 10 demo sessions per IP per hour.
  - 100 demo sessions per hour in total.

  The per-account and global limits don't rely on `X-Forwarded-For`, so they still apply to anyone who forges it by calling the API host directly.
- Request logs record only method, URL and status. Headers, and therefore cookies, are never logged.
- Each demo login creates a separate account that is deleted after 24 hours.

## Testing

| Suite | What it covers | Count |
| --- | --- | --- |
| `packages/shared` | Amount and date parsing in SA formats, rule matching | 51 |
| `apps/api` | Integration tests against a real Postgres: auth, rate limits, cross-site write blocking, per-user isolation, the import preview/commit/duplicate/undo flow, bad uploads, budgets, alerts, dashboard totals; unit tests for the CSV parser | 64 |
| `apps/web` | Components with MSW: demo login, network and rate-limit errors, validation messages, loading, empty and error states with retry, optimistic-update rollback, the CSV review and commit flow; receipt text parsing | 20 |
| `e2e` | Playwright on desktop and mobile against the production build: demo, CSV import with duplicates, logout, session expiry, auth redirect, no horizontal scroll | 10 |

GitHub Actions runs the typecheck, every test suite and the build on each push, then runs the Playwright suite against a fresh Postgres.

## Running locally

You need Node 20 or later (developed on 24) and Docker.

```bash
cd 01-expense-tracker
cp .env.example .env          # then set JWT_SECRET to a long random string
npm install
npm run db:up                 # Postgres 16 on localhost:5432
cd apps/api && npx prisma generate && npx prisma migrate dev && cd ../..
npm run build -w packages/shared
npm run dev                   # API on :4000, web on http://localhost:5173
```

Tests:

```bash
npm test                      # unit + integration (creates an expenses_test database)
npm run build && npx playwright install chromium && npm run test:e2e
```

## Deployment

- **Web:** a Vercel Hobby project with its root directory set to `01-expense-tracker`. See [`vercel.json`](vercel.json).
- **API:** a Render free web service defined in [`/render.yaml`](../render.yaml). Migrations run when the service starts, because free instances have no pre-deploy step.
- **Database:** a Neon free project in Frankfurt, the same region as the API.

## Known limitations

- OCR quality depends on the photo. Clear, flat, well-lit receipts work well, but crumpled or faded ones often need manual correction. That's why there's always a review step.
- CSV detection works from column headers and content, not from per-bank templates. It hasn't been tested against every South African bank's export, so the manual column mapping is the fallback.
- No Content-Security-Policy header is set yet. Tesseract.js loads its worker and language data from a CDN, and that would need to be allow-listed.
