"""API tests against a real pgvector database seeded with a few by-law passages.

Run with a Postgres+pgvector database at TEST_DATABASE_URL (defaults to the local
Docker one). The model is replaced by a fake so no API key is needed.
"""

import json
import os

import psycopg
import pytest

TEST_DB = os.environ.get("TEST_DATABASE_URL", "postgresql://postgres:postgres@localhost:5433/bylaws_test")
os.environ["DATABASE_URL"] = TEST_DB
os.environ["GEMINI_API_KEY"] = ""
os.environ["RATE_LIMIT_PER_IP_PER_HOUR"] = "3"
os.environ["GLOBAL_DAILY_QUESTION_CAP"] = "5"
os.environ["TRUST_PROXY_HOPS"] = "1"

pytestmark = pytest.mark.integration

PASSAGES = [
    ("nuisances", "Nuisances By-law", "6", "Vegetation",
     "No person may allow any tree or other growth on any premises under his or her control to interfere with "
     "overhead wires or become a source of danger to persons using a public road. The Municipality may by written "
     "notice direct the owner to prune or remove such tree."),
    ("beaches", "Beaches By-law, 2015", "11", "Animals",
     "No person may bring any animal onto any part of the beach area except with the written permission of the "
     "Municipality or in an area designated for animals."),
    ("water", "Water By-law, 2022", "89", "Unauthorised connections",
     "A person may not make an illegal connection to the water supply system."),
]


def _ensure_database() -> None:
    admin = TEST_DB.rsplit("/", 1)[0] + "/postgres"
    name = TEST_DB.rsplit("/", 1)[1]
    with psycopg.connect(admin, autocommit=True) as conn:
        if not conn.execute("SELECT 1 FROM pg_database WHERE datname = %s", (name,)).fetchone():
            conn.execute(f'CREATE DATABASE "{name}"')


@pytest.fixture(scope="module")
def client():
    _ensure_database()
    from fastapi.testclient import TestClient

    from app import main
    from app.db import connection
    from app.embeddings import embed_passages

    with TestClient(main.app) as c:
        with connection() as conn:
            conn.execute("TRUNCATE documents, chunks, question_log, eval_runs RESTART IDENTITY CASCADE")
            vectors = embed_passages([f"{t}. Section {s}: {h}\n{body}" for _, t, s, h, body in PASSAGES])
            for (slug, title, section, heading, body), vector in zip(PASSAGES, vectors):
                conn.execute(
                    "INSERT INTO documents (slug, title, source_url, sha256, pages, ocr) VALUES (%s, %s, %s, %s, 10, false)",
                    (slug, title, f"https://example.gov.za/{slug}.pdf", "0" * 64),
                )
                conn.execute(
                    """INSERT INTO chunks (document_slug, ordinal, section, heading, chapter, page_start, page_end, content, embedding)
                       VALUES (%s, 0, %s, %s, NULL, 4, 4, %s, %s)""",
                    (slug, section, heading, body, vector),
                )
            conn.commit()
        yield c


class FakeLLM:
    def __init__(self):
        self.calls = 0
        self.fail = False

    def generate(self, system: str, prompt: str) -> str:
        self.calls += 1
        if self.fail:
            raise TimeoutError("provider timed out")
        return json.dumps({"answerable": True, "answer": "Trees must not interfere with overhead wires [1].", "cited_sources": [1]})


@pytest.fixture
def llm(client):
    from app import main
    from app.db import connection

    with connection() as conn:
        conn.execute("TRUNCATE question_log")
        conn.commit()
    fake = FakeLLM()
    main._llm = fake
    yield fake
    main._llm = None


def ask(client, question: str, ip: str = "198.51.100.7"):
    return client.post("/api/ask", json={"question": question}, headers={"X-Forwarded-For": ip})


def test_health_and_info(client):
    assert client.get("/api/health").json() == {"status": "ok"}
    info = client.get("/api/info").json()
    assert info["documents"] == 3
    assert len(info["examples"]) >= 3


def test_answers_with_citations_to_the_official_source(client, llm):
    res = ask(client, "My neighbour's tree is touching the power lines. What can be done?")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "answered"
    citation = body["citations"][0]
    assert citation["bylaw"] == "Nuisances By-law"
    assert citation["section"] == "6"
    assert citation["url"] == "https://example.gov.za/nuisances.pdf#page=4"
    assert body["timings"]["total_ms"] >= body["timings"]["retrieval_ms"]


def test_off_topic_questions_get_i_dont_know_without_an_llm_call(client, llm):
    body = ask(client, "What is the capital of France?").json()
    assert body["status"] == "unknown"
    assert body["answer"].startswith("I don't know")
    assert body["citations"] == []
    assert llm.calls == 0


def test_rejects_empty_and_overlong_questions(client, llm):
    assert ask(client, "  ").status_code == 422
    res = ask(client, "x" * 501)
    assert res.status_code == 422
    assert res.json()["error"]["message"] == "Questions are limited to 500 characters."


def test_per_visitor_hourly_limit(client, llm):
    for _ in range(3):
        assert ask(client, "Can I take my dog to the beach?", ip="203.0.113.1").status_code == 200
    blocked = ask(client, "Can I take my dog to the beach?", ip="203.0.113.1")
    assert blocked.status_code == 429
    assert "last hour" in blocked.json()["error"]["message"]
    # A different visitor is unaffected.
    assert ask(client, "Can I take my dog to the beach?", ip="203.0.113.2").status_code == 200


def test_global_daily_cap_on_llm_calls(client, llm):
    for i in range(5):
        assert ask(client, "Can I take my dog to the beach?", ip=f"192.0.2.{i}").status_code == 200
    capped = ask(client, "Can I take my dog to the beach?", ip="192.0.2.99")
    assert capped.status_code == 429
    assert "daily question limit" in capped.json()["error"]["message"]


def test_the_ip_log_stores_only_salted_hashes(client, llm):
    ask(client, "Can I take my dog to the beach?", ip="198.51.100.200")
    from app.db import connection

    with connection() as conn:
        keys = [r["client_key"] for r in conn.execute("SELECT client_key FROM question_log").fetchall()]
    assert keys and all(len(k) == 64 and "198.51" not in k for k in keys)


def test_provider_failure_returns_a_clear_error(client, llm):
    llm.fail = True
    res = ask(client, "Is an illegal water connection an offence?")
    assert res.status_code == 502
    assert "unavailable" in res.json()["error"]["message"]


def test_security_headers_on_pages(client):
    res = client.get("/")
    assert res.status_code == 200
    assert "Not legal advice" in res.text
    assert "default-src 'self'" in res.headers["content-security-policy"]
    assert res.headers["x-frame-options"] == "DENY"
