"""Document parsing, sliding-window chunking, context-window budgeting, deduplication, and Prompt Studio rendering."""

from __future__ import annotations

import csv
import io
import json
import re
from typing import Dict, List, Tuple

from app.domain.platform import VectorSearchHit


def parse_document_text(raw_text: str, content_type: str) -> str:
    """Normalize TXT, Markdown, JSON, and CSV inputs cleanly for chunking."""
    ct = content_type.lower()
    if "json" in ct:
        try:
            obj = json.loads(raw_text)
            return json.dumps(obj, indent=2, ensure_ascii=False)
        except Exception:
            return raw_text
    if "csv" in ct:
        try:
            reader = csv.reader(io.StringIO(raw_text))
            rows = [" | ".join(r) for r in reader if r]
            return "\n".join(rows)
        except Exception:
            return raw_text
    return raw_text


def chunk_text(
    text: str, *, chunk_size_chars: int = 800, chunk_overlap_chars: int = 120
) -> List[str]:
    """Split text into overlapping chunks preserving readability boundaries."""
    cleaned = re.sub(r"\r\n", "\n", text).strip()
    if not cleaned:
        return []
    if len(cleaned) <= chunk_size_chars:
        return [cleaned]

    step = max(1, chunk_size_chars - min(chunk_overlap_chars, chunk_size_chars // 2))
    chunks: List[str] = []
    start = 0
    while start < len(cleaned):
        end = min(len(cleaned), start + chunk_size_chars)
        segment = cleaned[start:end].strip()
        if segment:
            chunks.append(segment)
        if end >= len(cleaned):
            break
        start += step
    return chunks


def optimize_context_hits(
    hits: List[VectorSearchHit],
    *,
    max_context_tokens: int,
    deduplicate: bool = True,
) -> Tuple[List[VectorSearchHit], str, int]:
    """Deduplicate, budget within max_context_tokens, and assemble source-cited context."""
    seen_fingerprints = set()
    kept: List[VectorSearchHit] = []
    used_tokens = 0
    assembled_parts: List[str] = []

    for hit in hits:
        fp = re.sub(r"\s+", " ", hit.text.lower()).strip()
        if deduplicate and fp in seen_fingerprints:
            continue
        if used_tokens + hit.token_estimate > max_context_tokens and kept:
            break
        seen_fingerprints.add(fp)
        citation_idx = len(kept) + 1
        numbered = hit.model_copy(update={"citation_index": citation_idx})
        kept.append(numbered)
        used_tokens += hit.token_estimate
        assembled_parts.append(
            f"[{citation_idx}] (Source: {hit.document_title} / {hit.file_name}, chunk #{hit.chunk_index})\n{hit.text}"
        )

    return kept, "\n\n".join(assembled_parts), used_tokens


_VAR_PATTERN = re.compile(r"\{\{\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\}\}")


def extract_prompt_variables(template: str) -> List[str]:
    return sorted(set(_VAR_PATTERN.findall(template)))


def render_prompt_template(template: str, variables: Dict[str, str]) -> Tuple[str, List[str]]:
    """Render `{{var}}` placeholders cleanly and report any missing variables."""
    required = extract_prompt_variables(template)
    missing = [v for v in required if v not in variables]

    def _sub(match: re.Match) -> str:
        key = match.group(1)
        return str(variables.get(key, match.group(0)))

    return _VAR_PATTERN.sub(_sub, template), missing

