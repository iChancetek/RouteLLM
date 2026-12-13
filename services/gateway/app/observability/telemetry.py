"""Native OpenTelemetry instrumentation (100% independent of WYRES or external collectors)."""

from __future__ import annotations

from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from typing import Dict, Iterator, Optional

from opentelemetry import trace
from opentelemetry.trace import Span, Status, StatusCode

from app.domain.models import utc_now

TRACER_NAME = "routellm.gateway"


def get_tracer() -> trace.Tracer:
    return trace.get_tracer(TRACER_NAME)


def compute_tps(output_tokens: int, latency_ms: float) -> Optional[float]:
    """Compute observed output tokens per second from real latency; None if unmeasurable."""
    if output_tokens <= 0 or latency_ms <= 0:
        return None
    return round(output_tokens / (latency_ms / 1000.0), 2)


def telemetry_ttl_timestamp(days: int = 30) -> datetime:
    """TTL expiration timestamp matching firestore.indexes.json telemetry.expiresAt override."""
    return utc_now() + timedelta(days=days)


@contextmanager
def start_genai_span(
    span_name: str,
    *,
    tenant_id: str,
    request_id: str,
    attributes: Optional[Dict[str, object]] = None,
) -> Iterator[Span]:
    """Create a native OpenTelemetry span with GenAI + RouteLLM semantic attributes.

    Never fails or blocks request execution regardless of exporter configuration.
    """
    tracer = get_tracer()
    with tracer.start_as_current_span(span_name) as span:
        try:
            span.set_attribute("routellm.tenant.id", tenant_id)
            span.set_attribute("routellm.request.id", request_id)
            if attributes:
                for key, val in attributes.items():
                    if val is not None:
                        span.set_attribute(key, val)
        except Exception:
            pass
        try:
            yield span
        except Exception as exc:
            try:
                span.set_status(Status(StatusCode.ERROR, str(exc)))
                span.record_exception(exc)
            except Exception:
                pass
            raise

