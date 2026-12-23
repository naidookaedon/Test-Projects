# Handoff: Project 2 (eThekwini by-laws assistant)

Paused on 2026-12-23. This file lives only on the `project-2-wip` branch. Delete it before merging into `main`.

## State of the branches

- `main` (pushed): Project 1 complete and live (https://rand-budget.vercel.app). Project 2 is listed in the root README as not live yet. Main holds no Project 2 code apart from `02-rag-chatbot/.env.example`.
- `project-2-wip` (pushed as a backup): all Project 2 work, 14 commits on top of `main` (the last one adds this file). Not merged.

## Done

- Source list: 48 English promulgated by-laws from bylaws.durban.gov.za (`data/sources.json`).
- Ingestion (`python -m ingest.pipeline`): download, OCR of scanned PDFs (OCRmyPDF in Docker), cleaning, section-aware chunking, embeddings (bge-small, 384 dimensions), transactional load per document, skips unchanged files. `--production` loads the hosted database.
- Retrieval: hybrid pgvector (HNSW) and Postgres full-text search, fused with RRF, synonym expansion, tables of contents skipped, near-duplicates removed. hit@6 is 91.3% on the evaluation set. The synonym list was written after seeing the misses, so the gain is partly tuned to this set; say so in the README.
- Generation: Gemini with a JSON schema; only valid citations are kept; answers "I don't know" when retrieval similarity is below 0.62 or no valid citation remains; falls back from gemini-3.1-flash-lite to gemini-3.5-flash-lite on 429 and 503 errors.
- API and frontend: FastAPI, /api/ask with per-IP hourly and global daily limits (salted IP hashes), strict CSP, "not legal advice / unofficial" notice, example questions, cold-start, timeout and error states, evaluation dashboard at /evaluation.
- Evaluation: 54 questions (46 answerable, 8 unanswerable) and `python -m evaluation.run`. A 4-question smoke run passed. The full run has not completed (see below).
- Tests: 31 pytest tests (ingest, generation, API integration), all passing locally on 2026-12-23. CI workflow `.github/workflows/rag-chatbot.yml` written. It runs on pushes to `main` and on pull requests, so it hasn't run yet.
- Render service `durban-bylaws-assistant` defined in `render.yaml` (on this branch only).

## Your pending setup steps

1. **Neon:** create a project named `bylaws-assistant` (region Frankfurt, connection pooling off). Copy its connection string.
2. **Local .env:** add `PRODUCTION_DATABASE_URL=<that string>` to `02-rag-chatbot/.env`. In Notepad, use Save As with "All files (*.*)" so it doesn't become `.env.txt`. Never paste it into chat or commit it.
3. **Render (after the merge to main):** in Render, sync the blueprint. It will offer the new `durban-bylaws-assistant` service. Enter `DATABASE_URL` (the Neon string) and `GEMINI_API_KEY` in Render's dashboard. Stop if Render asks for a card. Note that the free tier's 750 instance-hours a month are shared by both services.

## What's left

1. Full evaluation run: `python -u -m evaluation.run`. The last attempt was stopped by the system because the computer was low on memory. Close other heavy apps first. Commit `evaluation/results/latest.json` with the real numbers; the live dashboard falls back to that file.
2. Load production: `python -m ingest.pipeline --production` (after setup steps 1 and 2).
3. Open a PR from `project-2-wip` to `main` so CI runs. Drop this file, then merge. Render deploys the new service.
4. Verify the live site in a real browser: example questions, cited answers, "I don't know", rate limit (429), the evaluation page, and the mobile layout. Take real screenshots.
5. Write `02-rag-chatbot/README.md`: summary, screenshots, stack, architecture, ingestion, real evaluation results, local setup, and limitations (synonym tuning, judge from the same model family, cold starts, shared free hours).
6. Update the root README with the live link.
7. Write up the design decisions and likely interview questions.

## Resuming locally

```
cd 02-rag-chatbot
docker compose up -d            # pgvector on port 5433 (data volume kept)
.venv\Scripts\activate
python -m pytest -q
uvicorn app.main:app --reload   # http://localhost:8000
```

`.env` (local DATABASE_URL and GEMINI_API_KEY), the downloaded PDFs (`data/raw`, `data/ocr`) and `.model-cache` are gitignored and stay only on this machine.
