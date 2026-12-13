"""Enterprise Governance & Configurable PII Detection / Redaction engine."""

from __future__ import annotations

import re
from typing import Dict, Iterable, List, Tuple

PII_PATTERNS: Dict[str, re.Pattern[str]] = {
    "email": re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b"),
    "ssn": re.compile(r"\b\d{3}-\d{2}-\d{4}\b"),
    "phone": re.compile(r"\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b"),
    "credit_card": re.compile(r"\b(?:\d{4}[-\s]?){3}\d{4}\b"),
    "api_key": re.compile(r"\b(?:sk-[A-Za-z0-9_-]{16,}|rllm_live_[A-Za-z0-9_-]{16,})\b"),
}


def detect_and_redact_pii(
    text: str, categories: Iterable[str] | None = None
) -> Tuple[str, Dict[str, int]]:
    """Detect and redact configured PII & secret categories deterministically."""
    active = list(categories) if categories is not None else list(PII_PATTERNS.keys())
    redacted = text
    findings: Dict[str, int] = {}

    for cat in active:
        pattern = PII_PATTERNS.get(cat)
        if pattern is None:
            continue
        matches = pattern.findall(redacted)
        if matches:
            findings[cat] = len(matches)
            redacted = pattern.sub(f"[REDACTED_{cat.upper()}]", redacted)

    return redacted, findings

