"""Cryptographically secure RouteLLM API key generation and HMAC-SHA256 hashing."""

from __future__ import annotations

import hashlib
import hmac
import secrets
from typing import Tuple

API_KEY_SCHEME_PREFIX = "rllm_live_"


def generate_api_key() -> Tuple[str, str]:
    """Generate a cryptographically secure API key and its non-sensitive display prefix.

    Returns:
        (raw_secret_key, key_prefix)
    """
    prefix_token = secrets.token_hex(4)  # 8 hex chars
    secret_part = secrets.token_urlsafe(32)
    raw_key = f"{API_KEY_SCHEME_PREFIX}{prefix_token}_{secret_part}"
    display_prefix = f"{API_KEY_SCHEME_PREFIX}{prefix_token}"
    return raw_key, display_prefix


def hash_api_key(raw_key: str, pepper: str) -> str:
    """Compute a deterministic HMAC-SHA256 digest suitable for Firestore O(1) lookup."""
    return hmac.new(
        key=pepper.encode("utf-8"),
        msg=raw_key.encode("utf-8"),
        digestmod=hashlib.sha256,
    ).hexdigest()


def verify_api_key_hash(raw_key: str, expected_hash: str, pepper: str) -> bool:
    """Constant-time hash verification."""
    actual = hash_api_key(raw_key, pepper)
    return hmac.compare_digest(actual, expected_hash)

