"""Local sentence embeddings (bge-small, 384 dimensions) via ONNX, so queries need no API."""

from __future__ import annotations

from functools import lru_cache

import numpy as np
from fastembed import TextEmbedding

from app.config import get_settings


@lru_cache
def get_model() -> TextEmbedding:
    settings = get_settings()
    return TextEmbedding(settings.embedding_model, cache_dir=str(settings.embedding_cache_dir))


def embed_passages(texts: list[str]) -> list[np.ndarray]:
    return list(get_model().passage_embed(texts, batch_size=64))


def embed_query(text: str) -> np.ndarray:
    # bge models expect queries with an instruction prefix; query_embed adds it.
    return next(iter(get_model().query_embed([text])))
