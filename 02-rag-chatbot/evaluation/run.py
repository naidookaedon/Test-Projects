"""Run the evaluation set end to end and store the results for the dashboard.

    python -m evaluation.run                 # full run (retrieval, answers, faithfulness judge)
    python -m evaluation.run --limit 5       # quick smoke run

Metrics
- Retrieval hit rate: an expected (by-law, section) is among the passages given to the model.
- Citation accuracy: of the answered answerable questions, the share that cite an expected section.
- Faithfulness: of all answers given, the share a judge model finds fully supported by the cited text.
- Abstention: unanswerable questions correctly answered with "I don't know".
- False refusals: answerable questions answered with "I don't know".
- Latency: end-to-end time per question, as a user would experience it locally.
"""

from __future__ import annotations

import argparse
import json
import statistics
import time
from datetime import datetime, timezone
from pathlib import Path

from pydantic import BaseModel

import app.net  # noqa: F401
from app.config import get_settings
from app.db import connection
from app.generation import LLM, GeminiLLM, answer_question, get_llm
from app.retrieval import retrieve

HERE = Path(__file__).parent
RESULTS = HERE / "results"

JUDGE_PROMPT = """You check whether an answer is fully supported by its sources.

Sources:
{sources}

Answer:
{answer}

List every claim in the answer that the sources do not directly support (paraphrase is fine;
added facts, numbers, conditions or advice not in the sources are not). Respond as JSON."""


class Judgement(BaseModel):
    faithful: bool
    unsupported_claims: list[str]


def with_retries(fn, attempts: int = 5):
    """Retry rate-limit and transient provider errors with exponential backoff."""
    for attempt in range(attempts):
        try:
            return fn()
        except Exception as err:  # the SDK raises its own error types with an HTTP code
            code = getattr(err, "code", None) or getattr(err, "status_code", None)
            if code not in (429, 500, 502, 503, 504) or attempt == attempts - 1:
                raise
            wait = min(60, 5 * 2**attempt)
            print(f"    provider returned {code}, retrying in {wait}s")
            time.sleep(wait)


class RetryingLLM:
    def __init__(self, inner: LLM, pause: float):
        self.inner, self.pause = inner, pause

    def generate(self, system: str, prompt: str) -> str:
        time.sleep(self.pause)  # stay under the free tier's requests-per-minute limit
        return with_retries(lambda: self.inner.generate(system, prompt))


def judge(llm: LLM, answer: str, sources: dict[int, str]) -> Judgement:
    """`sources` maps each cited number to its text, keeping the numbers the answer uses."""
    numbered = "\n\n".join(f"[{n}] {text}" for n, text in sorted(sources.items()))
    raw = llm.generate("You are a strict fact checker.", JUDGE_PROMPT.format(sources=numbered, answer=answer))
    try:
        return Judgement.model_validate(json.loads(raw))
    except (json.JSONDecodeError, ValueError):
        return Judgement(faithful=False, unsupported_claims=["judge output could not be parsed"])


def percentile(values: list[float], pct: float) -> float:
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, round(pct / 100 * (len(ordered) - 1)))]


def run(limit: int | None, pause: float) -> dict:
    settings = get_settings()
    base = get_llm()
    if base is None:
        raise SystemExit("GEMINI_API_KEY is not set; add it to .env to run the evaluation.")
    llm = RetryingLLM(base, pause)
    judge_llm = RetryingLLM(
        GeminiLLM(settings.gemini_api_key, [settings.gemini_model, settings.gemini_fallback_model], Judgement, 0.0),
        pause,
    )

    questions = [json.loads(l) for l in (HERE / "questions.jsonl").read_text(encoding="utf-8").splitlines() if l.strip()]
    if limit:
        questions = questions[:limit]
    retrieve("warm up")

    results = []
    for q in questions:
        started = time.perf_counter()
        passages = retrieve(q["question"])
        retrieval_ms = (time.perf_counter() - started) * 1000
        answer = answer_question(q["question"], passages, llm)
        total_ms = (time.perf_counter() - started) * 1000 - (pause * 1000 if answer.used_llm else 0)

        expected = {(e["bylaw"], e["section"]) for e in q["expected"]}
        retrieved = [(p.document_slug, p.section) for p in passages]
        cited = [(passages[c.number - 1].document_slug, c.section) for c in answer.citations]
        row = {
            "id": q["id"],
            "question": q["question"],
            "answerable": q["answerable"],
            "status": answer.status,
            "answer": answer.text,
            "reason": answer.reason,
            "expected": [f"{b} s{s}" for b, s in sorted(expected)],
            "retrieved": [f"{b} s{s}" for b, s in retrieved],
            "cited": [f"{b} s{s}" for b, s in cited],
            "retrieval_hit": bool(expected & set(retrieved)) if q["answerable"] else None,
            "citation_correct": bool(expected & set(cited)) if q["answerable"] and answer.status == "answered" else None,
            "retrieval_ms": round(retrieval_ms),
            "total_ms": round(total_ms),
            "faithful": None,
            "unsupported_claims": [],
        }
        if answer.status == "answered":
            sources = {c.number: passages[c.number - 1].content for c in answer.citations}
            verdict = judge(judge_llm, answer.text, sources)
            row["faithful"] = verdict.faithful and not verdict.unsupported_claims
            row["unsupported_claims"] = verdict.unsupported_claims
        results.append(row)
        flag = "ok " if (row["status"] == "answered") == q["answerable"] else "!! "
        print(f"{flag}{q['id']:30} {row['status']:9} hit={row['retrieval_hit']} cite={row['citation_correct']} faithful={row['faithful']} {row['total_ms']}ms")

    answerable = [r for r in results if r["answerable"]]
    unanswerable = [r for r in results if not r["answerable"]]
    answered = [r for r in results if r["status"] == "answered"]
    answered_answerable = [r for r in answerable if r["status"] == "answered"]
    rate = lambda xs, pred: round(sum(1 for x in xs if pred(x)) / len(xs), 4) if xs else None  # noqa: E731

    summary = {
        "questions": len(results),
        "answerable": len(answerable),
        "unanswerable": len(unanswerable),
        "retrieval_hit_rate": rate(answerable, lambda r: r["retrieval_hit"]),
        "answer_rate": rate(answerable, lambda r: r["status"] == "answered"),
        "citation_accuracy": rate(answered_answerable, lambda r: r["citation_correct"]),
        "faithfulness": rate(answered, lambda r: r["faithful"]),
        "abstention_accuracy": rate(unanswerable, lambda r: r["status"] == "unknown"),
        "false_refusal_rate": rate(answerable, lambda r: r["status"] == "unknown"),
        "latency_p50_ms": round(statistics.median(r["total_ms"] for r in results)),
        "latency_p95_ms": round(percentile([r["total_ms"] for r in results], 95)),
        "retrieval_p50_ms": round(statistics.median(r["retrieval_ms"] for r in results)),
    }
    config = {
        "model": settings.gemini_model,
        "embedding_model": settings.embedding_model,
        "top_k": settings.top_k,
        "min_similarity": settings.min_similarity,
        "expand_synonyms": settings.expand_synonyms,
        "skip_contents": settings.skip_contents,
        "judge_model": settings.gemini_model,
    }
    with connection() as conn:
        config["chunks"] = conn.execute("SELECT count(*) AS n FROM chunks").fetchone()["n"]
        if not limit:
            conn.execute(
                "INSERT INTO eval_runs (config, summary, results) VALUES (%s, %s, %s)",
                (json.dumps(config), json.dumps(summary), json.dumps(results)),
            )
            conn.commit()

    if not limit:
        RESULTS.mkdir(exist_ok=True)
        created_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
        (RESULTS / "latest.json").write_text(
            json.dumps({"created_at": created_at, "config": config, "summary": summary, "results": results}, indent=2),
            encoding="utf-8",
        )
    print(json.dumps(summary, indent=2))
    return summary


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--limit", type=int, help="only run the first N questions (results are not saved)")
    parser.add_argument("--pause", type=float, default=4.0, help="seconds between model calls")
    args = parser.parse_args()
    run(args.limit, args.pause)
