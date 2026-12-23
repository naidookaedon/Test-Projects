from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=ROOT / ".env", extra="ignore")

    database_url: str = "postgresql://postgres:postgres@localhost:5433/bylaws"
    # Only used locally by `python -m ingest.pipeline --production` to load the hosted database.
    production_database_url: str = ""
    gemini_api_key: str = ""
    gemini_model: str = "gemini-3.1-flash-lite"
    # Tried when the primary model is overloaded (503) or rate limited (429).
    gemini_fallback_model: str = "gemini-3.5-flash-lite"

    embedding_model: str = "BAAI/bge-small-en-v1.5"
    embedding_cache_dir: Path = ROOT / ".model-cache"

    # Retrieval
    top_k: int = 6
    candidates_per_retriever: int = 30
    # Below this cosine similarity for the best chunk, refuse without calling the LLM.
    # Calibrated on the evaluation set: answerable questions scored >= 0.687, clearly
    # off-topic ones as low as 0.49. Borderline cases are left to the model's grounding rules.
    min_similarity: float = 0.62
    # Map everyday words ("creche", "car") to the by-laws' terms for keyword search.
    expand_synonyms: bool = True
    # Leave out table-of-contents chunks, which vaguely match everything.
    skip_contents: bool = True

    # Public demo protection
    rate_limit_per_ip_per_hour: int = 20
    global_daily_question_cap: int = 300
    ip_hash_salt: str = "change-me-in-production"
    trust_proxy_hops: int = 1

    @property
    def llm_enabled(self) -> bool:
        return bool(self.gemini_api_key)


@lru_cache
def get_settings() -> Settings:
    return Settings()
