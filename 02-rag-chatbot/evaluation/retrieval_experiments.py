"""Compare retrieval variants on the evaluation questions (no LLM calls).

    python -m evaluation.retrieval_experiments
"""

from __future__ import annotations

import json
from pathlib import Path

from app import retrieval
from app.config import get_settings

QUESTIONS = [json.loads(line) for line in (Path(__file__).parent / "questions.jsonl").read_text(encoding="utf-8").splitlines() if line.strip()]


def score(top_k: int) -> tuple[float, float]:
    answerable = [q for q in QUESTIONS if q["answerable"]]
    hits, reciprocal = 0, 0.0
    for q in answerable:
        expected = {(e["bylaw"], e["section"]) for e in q["expected"]}
        passages = retrieval.retrieve(q["question"], top_k=top_k)
        rank = next((i for i, p in enumerate(passages, 1) if (p.document_slug, p.section) in expected), None)
        if rank:
            hits += 1
            reciprocal += 1 / rank
    return hits / len(answerable), reciprocal / len(answerable)


def main() -> None:
    settings = get_settings()
    retrieval.retrieve("warm up")
    variants = [
        ("baseline", {}),
        ("+ synonyms", {"expand_synonyms": True}),
        ("+ skip contents pages", {"skip_contents": True}),
        ("+ both", {"expand_synonyms": True, "skip_contents": True}),
    ]
    for name, flags in variants:
        for key in ("expand_synonyms", "skip_contents"):
            setattr(settings, key, flags.get(key, False))
        for k in (6, 8):
            hit, mrr = score(k)
            print(f"{name:24} hit@{k} = {hit:.1%}   MRR = {mrr:.3f}")


if __name__ == "__main__":
    main()
