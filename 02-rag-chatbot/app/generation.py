"""Grounded answer generation with enforced citations and an explicit "I don't know"."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from typing import Protocol

from pydantic import BaseModel, Field

from app.config import get_settings
from app.retrieval import Passage

DONT_KNOW = (
    "I don't know. The eThekwini by-laws I can search don't clearly answer that. "
    "Try rephrasing, or check with eThekwini Municipality directly."
)

SYSTEM_PROMPT = """You answer questions about eThekwini Municipality (Durban) by-laws.

Rules:
- Use ONLY the numbered sources provided. Do not use outside knowledge, even if you are confident.
- If the sources do not clearly answer the question, set "answerable" to false.
- Every factual sentence in your answer must end with the source number(s) it relies on, like [2] or [1][3].
- Quote short phrases from the by-law when wording matters (fines, time limits, prohibitions).
- Be concise: 2 to 5 sentences, plain English, no legal advice beyond what the text says.
- If sources conflict or only partly answer, say so and answer only the supported part.
"""


class _ModelAnswer(BaseModel):
    answerable: bool = Field(description="True only if the sources clearly support an answer")
    answer: str = Field(description="The answer with [n] citations, or empty if not answerable")
    cited_sources: list[int] = Field(description="Numbers of the sources the answer relies on")


class LLM(Protocol):
    def generate(self, system: str, prompt: str) -> str: ...


class GeminiLLM:
    """Gemini with a fallback model, so a busy or rate-limited model doesn't break the demo."""

    def __init__(self, api_key: str, models: list[str], schema: type[BaseModel] = _ModelAnswer, temperature: float = 0.1):
        from google import genai  # imported lazily so tests don't need the SDK configured

        self._client = genai.Client(api_key=api_key)
        self._models = models
        self._schema = schema
        self._temperature = temperature

    def generate(self, system: str, prompt: str) -> str:
        from google.genai import errors, types

        config = types.GenerateContentConfig(
            system_instruction=system,
            temperature=self._temperature,
            max_output_tokens=600,
            response_mime_type="application/json",
            response_schema=self._schema,
        )
        for i, model in enumerate(self._models):
            try:
                response = self._client.models.generate_content(model=model, contents=prompt, config=config)
                return response.text or ""
            except errors.APIError as err:
                if err.code not in (429, 503) or i == len(self._models) - 1:
                    raise
        raise RuntimeError("no model configured")


@dataclass
class Citation:
    number: int
    label: str
    bylaw: str
    section: str | None
    heading: str
    page: int
    url: str
    excerpt: str


@dataclass
class Answer:
    status: str  # "answered" | "unknown"
    text: str
    citations: list[Citation] = field(default_factory=list)
    used_llm: bool = False
    reason: str | None = None  # why it fell back to "I don't know", for evaluation and logs


def build_prompt(question: str, passages: list[Passage]) -> str:
    blocks = []
    for n, p in enumerate(passages, start=1):
        blocks.append(f"[{n}] {p.citation_label} (page {p.page_start})\n{p.content}")
    return "Sources:\n\n" + "\n\n".join(blocks) + f"\n\nQuestion: {question}\n\nRespond as JSON."


def _excerpt(text: str, limit: int = 280) -> str:
    text = " ".join(text.split())
    return text if len(text) <= limit else text[: limit - 1].rsplit(" ", 1)[0] + "…"


def parse_model_output(raw: str, passages: list[Passage]) -> Answer:
    """Validate the model's JSON and keep only citations that point at real sources."""
    try:
        data = _ModelAnswer.model_validate(json.loads(raw))
    except (json.JSONDecodeError, ValueError):
        return Answer("unknown", DONT_KNOW, used_llm=True, reason="unparseable_model_output")

    if not data.answerable or not data.answer.strip():
        return Answer("unknown", DONT_KNOW, used_llm=True, reason="model_said_unanswerable")

    valid = range(1, len(passages) + 1)
    inline = {int(n) for n in re.findall(r"\[(\d+)\]", data.answer)}
    cited = sorted(n for n in set(data.cited_sources) | inline if n in valid)
    if not cited:
        # An answer that cites nothing it was given is not grounded; refuse rather than guess.
        return Answer("unknown", DONT_KNOW, used_llm=True, reason="no_valid_citations")

    # Drop inline markers that point at sources that don't exist.
    text = re.sub(r"\[(\d+)\]", lambda m: m.group(0) if int(m.group(1)) in valid else "", data.answer).strip()
    citations = [
        Citation(
            number=n,
            label=passages[n - 1].citation_label,
            bylaw=passages[n - 1].bylaw_title,
            section=passages[n - 1].section,
            heading=passages[n - 1].heading,
            page=passages[n - 1].page_start,
            url=passages[n - 1].link,
            excerpt=_excerpt(passages[n - 1].content),
        )
        for n in cited
    ]
    return Answer("answered", text, citations, used_llm=True)


def answer_question(question: str, passages: list[Passage], llm: LLM | None) -> Answer:
    settings = get_settings()
    if not passages or max(p.similarity for p in passages) < settings.min_similarity:
        # Nothing relevant enough was found: say so without spending an LLM call.
        return Answer("unknown", DONT_KNOW, reason="low_retrieval_similarity")
    if llm is None:
        return Answer("unknown", DONT_KNOW, reason="llm_not_configured")
    raw = llm.generate(SYSTEM_PROMPT, build_prompt(question, passages))
    return parse_model_output(raw, passages)


def get_llm() -> LLM | None:
    settings = get_settings()
    if not settings.llm_enabled:
        return None
    return GeminiLLM(settings.gemini_api_key, [settings.gemini_model, settings.gemini_fallback_model])
