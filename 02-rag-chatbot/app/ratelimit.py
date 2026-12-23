"""Rate limits for the public demo, stored in Postgres so restarts and sleeps don't reset them."""

from __future__ import annotations

import hashlib
from dataclasses import dataclass

from fastapi import Request

from app.config import get_settings
from app.db import connection


def client_ip(request: Request) -> str:
    """The visitor's IP, trusting only as many X-Forwarded-For hops as there are proxies we control."""
    hops = get_settings().trust_proxy_hops
    forwarded = [p.strip() for p in request.headers.get("x-forwarded-for", "").split(",") if p.strip()]
    if hops > 0 and forwarded:
        # Each trusted proxy appends the address it saw; count back from the right.
        return forwarded[-hops] if len(forwarded) >= hops else forwarded[0]
    return request.client.host if request.client else "unknown"


def client_key(request: Request) -> str:
    """A salted hash, so the log can rate limit without storing anyone's IP address."""
    salt = get_settings().ip_hash_salt
    return hashlib.sha256(f"{salt}:{client_ip(request)}".encode()).hexdigest()


@dataclass
class LimitResult:
    allowed: bool
    message: str = ""
    retry_after_seconds: int = 0


def check_limits(key: str) -> LimitResult:
    settings = get_settings()
    with connection() as conn:
        recent = conn.execute(
            "SELECT count(*) AS n FROM question_log WHERE client_key = %s AND asked_at > now() - interval '1 hour'",
            (key,),
        ).fetchone()["n"]
        if recent >= settings.rate_limit_per_ip_per_hour:
            return LimitResult(False, f"You've asked {recent} questions in the last hour. Please try again later.", 3600)

        today = conn.execute(
            "SELECT count(*) AS n FROM question_log WHERE used_llm AND asked_at >= date_trunc('day', now())",
        ).fetchone()["n"]
        if today >= settings.global_daily_question_cap:
            return LimitResult(
                False,
                "The demo has reached its daily question limit, which keeps it within a free API quota. Please try again tomorrow.",
                3600,
            )
    return LimitResult(True)


def record(key: str, used_llm: bool, latency_ms: int) -> None:
    with connection() as conn:
        conn.execute(
            "INSERT INTO question_log (client_key, used_llm, latency_ms) VALUES (%s, %s, %s)",
            (key, used_llm, latency_ms),
        )
        conn.commit()
