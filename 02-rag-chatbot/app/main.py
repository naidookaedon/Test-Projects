"""FastAPI app: the chat API, the evaluation API and the static web frontend."""

from __future__ import annotations

import json
import logging
import time
from contextlib import asynccontextmanager
from dataclasses import asdict
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, field_validator

import app.net  # noqa: F401  (OS trust store for outbound HTTPS)
from app.db import connection, get_pool
from app.embeddings import get_model
from app.generation import LLM, answer_question, get_llm
from app.ratelimit import check_limits, client_key, record
from app.retrieval import retrieve

log = logging.getLogger("bylaws")
STATIC = Path(__file__).with_name("static")

EXAMPLE_QUESTIONS = [
    "Do I need a permit to put up a billboard?",
    "Can my neighbour's overgrown trees be a nuisance?",
    "Is it an offence to connect to the water supply illegally?",
    "Can I sell food from a stall on the street?",
    "Are dogs allowed on Durban's beaches?",
    "What does the Fire Safety By-law say about storing gas cylinders?",
]


class AskRequest(BaseModel):
    question: str = Field(min_length=3, max_length=500)

    @field_validator("question")
    @classmethod
    def strip(cls, v: str) -> str:
        v = " ".join(v.split())
        if len(v) < 3:
            raise ValueError("Ask a question of at least a few words")
        return v


_llm: LLM | None = None


@asynccontextmanager
async def lifespan(_: FastAPI):
    global _llm
    # Load the embedding model and open the pool at startup, not on the first question.
    get_pool()
    get_model()
    _llm = get_llm()
    log.info("ready (llm %s)", "enabled" if _llm else "disabled")
    yield
    get_pool().close()


app = FastAPI(title="eThekwini By-laws Assistant", lifespan=lifespan, docs_url="/api/docs", redoc_url=None)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; "
        "connect-src 'self'; frame-ancestors 'none'; base-uri 'none'"
    )
    return response


@app.get("/api/health")
def health():
    with connection() as conn:
        conn.execute("SELECT 1")
    return {"status": "ok"}


@app.get("/api/info")
def info():
    with connection() as conn:
        row = conn.execute(
            "SELECT count(*) AS documents, coalesce(sum(pages), 0) AS pages, max(ingested_at) AS updated FROM documents"
        ).fetchone()
        chunks = conn.execute("SELECT count(*) AS n FROM chunks").fetchone()["n"]
    return {
        "documents": row["documents"],
        "pages": row["pages"],
        "chunks": chunks,
        "updated": row["updated"].isoformat() if row["updated"] else None,
        "examples": EXAMPLE_QUESTIONS,
        "llm_enabled": _llm is not None,
    }


@app.post("/api/ask")
def ask(body: AskRequest, request: Request):
    key = client_key(request)
    limit = check_limits(key)
    if not limit.allowed:
        return JSONResponse(
            status_code=429,
            content={"error": {"code": "rate_limited", "message": limit.message}},
            headers={"Retry-After": str(limit.retry_after_seconds)},
        )

    started = time.perf_counter()
    passages = retrieve(body.question)
    retrieval_ms = round((time.perf_counter() - started) * 1000)
    try:
        answer = answer_question(body.question, passages, _llm)
    except Exception:  # the LLM provider failed or timed out
        log.exception("generation failed")
        record(key, used_llm=True, latency_ms=round((time.perf_counter() - started) * 1000))
        raise HTTPException(status_code=502, detail="The answer service is unavailable right now. Please try again shortly.")
    total_ms = round((time.perf_counter() - started) * 1000)
    record(key, used_llm=answer.used_llm, latency_ms=total_ms)

    return {
        "status": answer.status,
        "answer": answer.text,
        "citations": [asdict(c) for c in answer.citations],
        "timings": {"retrieval_ms": retrieval_ms, "total_ms": total_ms},
    }


EVAL_RESULTS_FILE = Path(__file__).resolve().parent.parent / "evaluation" / "results" / "latest.json"


@app.get("/api/eval/latest")
def latest_eval():
    with connection() as conn:
        row = conn.execute("SELECT id, created_at, config, summary, results FROM eval_runs ORDER BY id DESC LIMIT 1").fetchone()
    if row:
        return {**row, "created_at": row["created_at"].isoformat()}
    # A fresh deployment has no runs of its own yet: show the results committed with the code.
    if EVAL_RESULTS_FILE.exists():
        data = json.loads(EVAL_RESULTS_FILE.read_text(encoding="utf-8"))
        return {"id": None, "created_at": data["created_at"], **{k: data[k] for k in ("config", "summary", "results")}}
    raise HTTPException(status_code=404, detail="No evaluation has been run yet")


@app.exception_handler(HTTPException)
async def http_error(_: Request, exc: HTTPException):
    return JSONResponse(status_code=exc.status_code, content={"error": {"code": "http_error", "message": exc.detail}})


@app.exception_handler(RequestValidationError)
async def validation_error(_: Request, exc: RequestValidationError):
    first = exc.errors()[0] if exc.errors() else {}
    message = str(first.get("msg", "Invalid request")).removeprefix("Value error, ")
    if first.get("type") == "string_too_long":
        message = "Questions are limited to 500 characters."
    elif first.get("type") in {"string_too_short", "missing"}:
        message = "Ask a question of at least a few words."
    return JSONResponse(status_code=422, content={"error": {"code": "validation_error", "message": message}})


@app.get("/")
def index():
    return FileResponse(STATIC / "index.html")


@app.get("/evaluation")
def evaluation_page():
    return FileResponse(STATIC / "evaluation.html")


app.mount("/static", StaticFiles(directory=STATIC), name="static")
