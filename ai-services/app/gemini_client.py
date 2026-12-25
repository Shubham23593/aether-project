from pathlib import Path
from threading import Lock
import logging
import os
import re
import time

from dotenv import load_dotenv
from google import genai
from google.genai import errors, types

load_dotenv()
load_dotenv(Path(__file__).resolve().parent.parent / ".env")

logger = logging.getLogger("uvicorn.error")

DEFAULT_GEMINI_MODEL = "gemini-flash-lite-latest"
DEFAULT_GEMINI_FALLBACK_MODELS = (
    "gemini-3.5-flash-lite",
    "gemini-2.5-flash-lite",
    "gemini-flash-latest",
    "gemini-3.5-flash",
    "gemini-3.1-flash-lite",
)
DEFAULT_GEMINI_API_VERSION = "v1beta"
_TRANSIENT_COOLDOWN_SECONDS = 15.0

_client: genai.Client | None = None
_client_lock = Lock()
_cooldown_lock = Lock()
_model_cooldowns: dict[str, float] = {}


def get_gemini_model() -> str:
    """Return the configured Gemini model name, falling back to the default."""
    model = os.getenv("GEMINI_MODEL", "").strip()
    return model or DEFAULT_GEMINI_MODEL


def get_gemini_fallback_models() -> list[str]:
    """Return ordered GA fallback models for transient 503/504/429 errors."""
    configured = os.getenv("GEMINI_FALLBACK_MODEL", "").strip()
    models = [configured] if configured else []
    for candidate in DEFAULT_GEMINI_FALLBACK_MODELS:
        if candidate not in models:
            models.append(candidate)
    return models


def get_gemini_api_version() -> str:
    """Return the Gemini API version; v1beta is required for preview models."""
    version = os.getenv("GEMINI_API_VERSION", "").strip()
    return version or DEFAULT_GEMINI_API_VERSION


def get_gemini_client() -> genai.Client:
    """Return the shared Gemini client, creating it from GEMINI_API_KEY once."""
    global _client
    if _client is None:
        with _client_lock:
            if _client is None:
                api_key = os.getenv("GEMINI_API_KEY", "").strip()
                if not api_key:
                    raise RuntimeError("GEMINI_API_KEY is missing")
                _client = genai.Client(
                    api_key=api_key,
                    http_options=types.HttpOptions(
                        api_version=get_gemini_api_version(),
                        timeout=45_000,
                        retry_options=types.HttpRetryOptions(attempts=1),
                    ),
                )
    return _client


def _is_transient_error(error: Exception) -> bool:
    """Return True for transient overload, quota, or aborted socket read errors."""
    code = getattr(error, "code", None)
    if code in {429, 500, 502, 503, 504}:
        return True
    if isinstance(error, errors.APIError):
        return getattr(error, "code", None) in {429, 500, 502, 503, 504}
    return type(error).__name__ in {"ReadError", "ReadTimeout", "ConnectTimeout", "ConnectError", "RemoteProtocolError"}


def _retry_delay_seconds(error: Exception, round_index: int) -> float:
    match = re.search(r"retry in (\d+(?:\.\d+)?)s", str(error), re.IGNORECASE)
    if match:
        return min(10.0, max(1.5, float(match.group(1)) + 0.5))
    return min(8.0, 2.0 * (round_index + 1))


def _candidate_models() -> list[str]:
    primary = get_gemini_model()
    ordered = [primary] + [m for m in get_gemini_fallback_models() if m and m != primary]
    now = time.monotonic()
    with _cooldown_lock:
        ready = [m for m in ordered if now >= _model_cooldowns.get(m, 0.0)]
    return ready or ordered


def generate_content_with_fallback(
    client: genai.Client,
    contents: str,
    config: types.GenerateContentConfig | None = None,
):
    """Call Gemini across fast models, cooling down rate-limited or overloaded ones."""
    kwargs = {"contents": contents}
    if config is not None:
        kwargs["config"] = config

    last_error: Exception | None = None
    for round_index in range(3):
        models_to_try = _candidate_models()
        for index, model_name in enumerate(models_to_try):
            try:
                return client.models.generate_content(model=model_name, **kwargs)
            except Exception as error:
                last_error = error
                if not _is_transient_error(error):
                    raise
                code = getattr(error, "code", None)
                cooldown = _retry_delay_seconds(error, round_index) if code == 429 else _TRANSIENT_COOLDOWN_SECONDS
                with _cooldown_lock:
                    _model_cooldowns[model_name] = time.monotonic() + cooldown
                if index + 1 < len(models_to_try):
                    logger.warning(
                        "Switching from %s to %s after transient %s (code=%s)",
                        model_name,
                        models_to_try[index + 1],
                        type(error).__name__,
                        code,
                    )
                    continue
        if round_index < 2 and last_error is not None:
            delay = _retry_delay_seconds(last_error, round_index)
            logger.warning("Transient Gemini capacity limit across pool; retrying in %.1fs", delay)
            time.sleep(delay)
            continue
        break
    assert last_error is not None
    raise last_error
