from collections import OrderedDict
from functools import lru_cache
import hashlib
from threading import Lock
from typing import TYPE_CHECKING, Literal

import numpy as np

if TYPE_CHECKING:
    from sentence_transformers import SentenceTransformer

_model_lock = Lock()
_cache_lock = Lock()
_MAX_CACHE_ENTRIES = 2048
_embedding_cache: OrderedDict[str, list[float]] = OrderedDict()


@lru_cache(maxsize=1)
def _get_model() -> "SentenceTransformer":
    # Loading is lazy so health and extraction routes don't load the embedding model.
    with _model_lock:
        from sentence_transformers import SentenceTransformer

        return SentenceTransformer("intfloat/multilingual-e5-small")


def _with_task_prefix(text: str, task: Literal["query", "passage"]) -> str:
    text = text.strip()
    for prefix in ("query: ", "passage: "):
        if text.startswith(prefix):
            text = text[len(prefix):]
            break
    return f"{task}: {text}"


def _cache_key(prepared: str) -> str:
    return hashlib.sha256(prepared.encode("utf-8")).hexdigest()


def generate_embeddings(
    texts: list[str], task: Literal["query", "passage"] = "passage"
) -> list[list[float]]:
    if not texts:
        return []
    prepared_list = [_with_task_prefix(text, task) for text in texts]
    keys = [_cache_key(item) for item in prepared_list]

    results: list[list[float] | None] = [None] * len(prepared_list)
    missing_indices: list[int] = []
    missing_texts: list[str] = []

    with _cache_lock:
        for idx, key in enumerate(keys):
            cached = _embedding_cache.get(key)
            if cached is not None:
                _embedding_cache.move_to_end(key)
                results[idx] = cached
            else:
                missing_indices.append(idx)
                missing_texts.append(prepared_list[idx])

    if missing_texts:
        encoded = _get_model().encode(missing_texts, normalize_embeddings=True).tolist()
        with _cache_lock:
            for idx, vector in zip(missing_indices, encoded):
                key = keys[idx]
                _embedding_cache[key] = vector
                _embedding_cache.move_to_end(key)
                while len(_embedding_cache) > _MAX_CACHE_ENTRIES:
                    _embedding_cache.popitem(last=False)
                results[idx] = vector

    return [vec for vec in results if vec is not None]


def generate_embedding(
    text: str, task: Literal["query", "passage"] = "passage"
) -> list[float]:
    return generate_embeddings([text], task=task)[0]


def embeddings_if_loaded(
    texts: list[str], task: Literal["query", "passage"] = "passage"
) -> list[list[float]] | None:
    """Return embeddings only when the embedding model is already cached in memory."""
    if not texts or _get_model.cache_info().currsize == 0:
        return None
    return generate_embeddings(texts, task=task)


def calculate_similarity(
    embedding1: list[float],
    embedding2: list[float]
) -> float:
    from sklearn.metrics.pairwise import cosine_similarity

    vector1 = np.asarray([embedding1], dtype=np.float32)
    vector2 = np.asarray([embedding2], dtype=np.float32)

    score = cosine_similarity(vector1, vector2)
    return float(score[0, 0])
