"""Hybrid retrieval: pgvector similarity plus Postgres full-text search, fused by rank."""

from __future__ import annotations

import re

from dataclasses import dataclass

from app.config import get_settings
from app.db import connection
from app.embeddings import embed_query

RRF_K = 60  # standard reciprocal rank fusion constant


@dataclass
class Passage:
    chunk_id: int
    document_slug: str
    bylaw_title: str
    source_url: str
    section: str | None
    heading: str
    chapter: str | None
    page_start: int
    page_end: int
    content: str
    similarity: float  # cosine similarity to the question (0 when found only by keywords)
    score: float  # fused rank score

    @property
    def citation_label(self) -> str:
        where = f"section {self.section} ({self.heading})" if self.section else self.heading
        return f"{self.bylaw_title}, {where}"

    @property
    def link(self) -> str:
        return f"{self.source_url}#page={self.page_start}"


# Everyday words people use, mapped to the terms the by-laws use.
SYNONYMS: dict[str, str] = {
    "car": "motor vehicle",
    "cars": "motor vehicles",
    "bakkie": "motor vehicle",
    "creche": "child care facility",
    "creches": "child care facility",
    "daycare": "child care facility",
    "billboard": "outdoor advertising sign",
    "billboards": "outdoor advertising sign",
    "b&b": "accommodation establishment",
    "guesthouse": "accommodation establishment",
    "guest house": "accommodation establishment",
    "rubbish": "waste refuse",
    "litter": "waste refuse",
    "street trader": "informal trader",
    "hawker": "informal trader",
    "braai": "fire",
    "dog": "animal",
    "dogs": "animal",
    "pets": "animal",
    "tent": "camp",
}

# A table-of-contents chunk is the preamble with many "12. Heading" lines.
_NOT_CONTENTS = r"NOT (c.section IS NULL AND regexp_count(c.content, '(^|\n)\d{1,3}\.\s') >= 5)"


def expand(question: str) -> str:
    text = question.lower()
    extra = [term for word, term in SYNONYMS.items() if re.search(rf"(?<![a-z]){re.escape(word)}(?![a-z])", text)]
    return f"{question} {' '.join(extra)}" if extra else question


_VECTOR_SQL = """
    SELECT c.id, 1 - (c.embedding <=> %(q)s) AS similarity
    FROM chunks c
    WHERE {filter}
    ORDER BY c.embedding <=> %(q)s
    LIMIT %(n)s
"""

# OR together the question's stemmed words, so a chunk only needs some of them:
# natural questions rarely share every word with the by-law text.
_KEYWORD_SQL = """
    WITH q AS (
        SELECT to_tsquery('english', string_agg(lexeme, ' | ')) AS query
        FROM unnest(to_tsvector('english', %(text)s))
    )
    SELECT c.id, ts_rank_cd(c.tsv, q.query) AS rank
    FROM chunks c, q
    WHERE q.query IS NOT NULL AND c.tsv @@ q.query AND {filter}
    ORDER BY rank DESC
    LIMIT %(n)s
"""

_FETCH_SQL = """
    SELECT c.id, c.document_slug, d.title, d.source_url, c.section, c.heading, c.chapter,
           c.page_start, c.page_end, c.content, 1 - (c.embedding <=> %(q)s) AS similarity
    FROM chunks c JOIN documents d ON d.slug = c.document_slug
    WHERE c.id = ANY(%(ids)s)
"""


def fuse(rankings: list[list[int]], k: int = RRF_K) -> dict[int, float]:
    """Reciprocal rank fusion: each list contributes 1 / (k + rank) per item."""
    scores: dict[int, float] = {}
    for ranking in rankings:
        for rank, item in enumerate(ranking, start=1):
            scores[item] = scores.get(item, 0.0) + 1.0 / (k + rank)
    return scores


def _words(text: str) -> set[str]:
    return set(re.findall(r"[a-z0-9]+", text.lower()))


def _drop_duplicates(ids: list[int], rows: dict[int, dict], threshold: float = 0.8) -> list[int]:
    """Some by-laws repeat others almost word for word; keep only the best-ranked copy."""
    kept: list[int] = []
    kept_words: list[set[str]] = []
    for i in ids:
        words = _words(rows[i]["content"])
        if any(len(words & w) / max(len(words | w), 1) >= threshold for w in kept_words):
            continue
        kept.append(i)
        kept_words.append(words)
    return kept


def retrieve(question: str, top_k: int | None = None) -> list[Passage]:
    settings = get_settings()
    top_k = top_k or settings.top_k
    n = settings.candidates_per_retriever
    vector = embed_query(question)
    keyword_text = expand(question) if settings.expand_synonyms else question
    where = _NOT_CONTENTS if settings.skip_contents else "TRUE"

    with connection() as conn:
        vector_ids = [r["id"] for r in conn.execute(_VECTOR_SQL.format(filter=where), {"q": vector, "n": n}).fetchall()]
        keyword_ids = [
            r["id"] for r in conn.execute(_KEYWORD_SQL.format(filter=where), {"text": keyword_text, "n": n}).fetchall()
        ]
        scores = fuse([vector_ids, keyword_ids])
        # Fetch extra so near-duplicates can be dropped without running short.
        best = sorted(scores, key=scores.get, reverse=True)[: top_k * 2]  # type: ignore[arg-type]
        rows = conn.execute(_FETCH_SQL, {"q": vector, "ids": best}).fetchall()

    by_id = {r["id"]: r for r in rows}
    best = _drop_duplicates([i for i in best if i in by_id], by_id)[:top_k]
    return [
        Passage(
            chunk_id=i,
            document_slug=by_id[i]["document_slug"],
            bylaw_title=by_id[i]["title"],
            source_url=by_id[i]["source_url"],
            section=by_id[i]["section"],
            heading=by_id[i]["heading"],
            chapter=by_id[i]["chapter"],
            page_start=by_id[i]["page_start"],
            page_end=by_id[i]["page_end"],
            content=by_id[i]["content"],
            similarity=float(by_id[i]["similarity"]),
            score=scores[i],
        )
        for i in best
        if i in by_id
    ]
