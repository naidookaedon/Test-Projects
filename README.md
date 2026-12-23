# Portfolio projects

Two independent projects in one repository. Each has its own README covering setup, architecture and tests.

| # | Project | Track | Live demo | Stack |
| --- | --- | --- | --- | --- |
| 1 | [**Rand Budget**: expense and budget tracker](01-expense-tracker/) | Full-stack web | https://rand-budget.vercel.app (click **Try the demo**) | React, TypeScript, Node/Express, PostgreSQL |
| 2 | **eThekwini by-laws assistant** (RAG chatbot) | Data / AI | Not live yet (in progress) | Python, FastAPI, pgvector |

## 1. Rand Budget (full-stack web)

Track spending in rand. Import bank statement CSVs in any layout with a review step and duplicate detection, scan receipts with in-browser OCR, auto-categorise transactions with rules, and set monthly budgets with alerts. Includes authentication, per-user data isolation, and unit, integration and end-to-end tests in CI.

[![Rand Budget dashboard](01-expense-tracker/docs/screenshots/dashboard.png)](https://rand-budget.vercel.app)

## 2. eThekwini by-laws assistant (data / AI)

*In progress, not yet deployed.* A retrieval-augmented chatbot that will answer questions about eThekwini Municipality by-laws, citing the by-law, section and source link, and saying when the sources don't support an answer, with an evaluation dashboard for retrieval and answer quality.

## Repository layout

```
01-expense-tracker/   Project 1 (npm workspaces: api, web, shared)
02-rag-chatbot/       Project 2 (in progress)
.github/workflows/    CI per project, triggered only by changes to that project
render.yaml           Render blueprint for the hosted APIs
```
