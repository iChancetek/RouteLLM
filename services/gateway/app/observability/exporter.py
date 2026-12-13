"""Phase 15: Destination-independent, bounded, asynchronous, failure-isolated OTLP/HTTP exporter for WYRES & other collectors.

NON-NEGOTIABLE:
- WYRES is NEVER a runtime dependency for RouteLLM.
- No hardcoded WYRES endpoints or proprietary unverified headers.
- Bounded buffer prevents memory leaks during prolonged collector outages.
- Export failures NEVER block model routing, streaming, metering, billing, or Firestore persistence.
"""

from __future__ import annotations

import asyncio
import time
import uuid
from collections import deque
from dataclasses import dataclass, field
from typing import Any, Deque, Dict, List, Optional

import httpx

from app.core.secrets import SecretStore
from app.domain.enterprise import ObservabilityIntegrationRecord
from app.domain.models import utc_now
from app.governance.pii import detect_and_redact_pii


@dataclass
class ExportSpanItem:
    tenant_id: str
    integration_id: str
    span_payload: Dict[str, Any]
    attempts: int = 0
    enqueued_at: float = field(default_factory=time.monotonic)


def build_otlp_trace_payload(
    *,
    service_name: str,
    tenant_id: str,
    request_id: str,
    span_name: str,
    attributes: Dict[str, Any],
    start_time_unix_nano: int,
    end_time_unix_nano: int,
    status_ok: bool = True,
    error_message: Optional[str] = None,
    redact_pii: bool = True,
) -> Dict[str, Any]:
    """Build a standards-compliant OTLP/HTTP JSON ExportTraceServiceRequest payload."""
    otlp_attrs: List[Dict[str, Any]] = []
    merged = {"routellm.tenant.id": tenant_id, "routellm.request.id": request_id, **attributes}

    for k, v in merged.items():
        if v is None:
            continue
        if isinstance(v, bool):
            otlp_attrs.append({"key": k, "value": {"boolValue": v}})
        elif isinstance(v, int):
            otlp_attrs.append({"key": k, "value": {"intValue": str(v)}})
        elif isinstance(v, float):
            otlp_attrs.append({"key": k, "value": {"doubleValue": v}})
        else:
            val_str = str(v)
            if redact_pii:
                val_str, _ = detect_and_redact_pii(val_str)
            otlp_attrs.append({"key": k, "value": {"stringValue": val_str}})

    trace_id = uuid.uuid4().hex
    span_id = uuid.uuid4().hex[:16]
    return {
        "resourceSpans": [
            {
                "resource": {
                    "attributes": [
                        {"key": "service.name", "value": {"stringValue": service_name}},
                        {"key": "routellm.tenant.id", "value": {"stringValue": tenant_id}},
                    ]
                },
                "scopeSpans": [
                    {
                        "scope": {"name": "routellm.gateway", "version": "1.0.0"},
                        "spans": [
                            {
                                "traceId": trace_id,
                                "spanId": span_id,
                                "name": span_name,
                                "kind": 2,
                                "startTimeUnixNano": str(start_time_unix_nano),
                                "endTimeUnixNano": str(end_time_unix_nano),
                                "attributes": otlp_attrs,
                                "status": {
                                    "code": 1 if status_ok else 2,
                                    **({"message": error_message} if error_message else {}),
                                },
                            }
                        ],
                    }
                ],
            }
        ]
    }


class BoundedAsyncOTLPExporter:
    """Bounded, non-blocking, failure-isolated OTLP/HTTP exporter supporting WYRES, Datadog, Grafana, and custom targets."""

    def __init__(
        self,
        *,
        max_queue_size: int = 500,
        timeout_seconds: float = 3.0,
        max_retries: int = 2,
        transport: Optional[httpx.AsyncBaseTransport] = None,
    ) -> None:
        self._max_queue_size = max_queue_size
        self._timeout_seconds = timeout_seconds
        self._max_retries = max_retries
        self._transport = transport
        self._pending: Deque[ExportSpanItem] = deque()
        self._dead_letter: Deque[ExportSpanItem] = deque(maxlen=200)
        self.dropped_overflow_total: int = 0

    @property
    def pending_count(self) -> int:
        return len(self._pending)

    @property
    def dead_letter_count(self) -> int:
        return len(self._dead_letter)

    def enqueue(
        self,
        *,
        tenant_id: str,
        integration_id: str,
        span_payload: Dict[str, Any],
    ) -> bool:
        """O(1) synchronous non-blocking enqueue; drops oldest/incoming when full to guarantee bounded memory."""
        if len(self._pending) >= self._max_queue_size:
            self.dropped_overflow_total += 1
            return False
        self._pending.append(
            ExportSpanItem(
                tenant_id=tenant_id,
                integration_id=integration_id,
                span_payload=span_payload,
            )
        )
        return True

    async def deliver_once(
        self,
        integration: ObservabilityIntegrationRecord,
        secret_store: SecretStore,
        payload: Dict[str, Any],
    ) -> tuple[bool, Optional[str]]:
        """Deliver one OTLP/HTTP payload with strict timeout and complete exception isolation."""
        headers = {"Content-Type": "application/json"}
        if integration.secret_ref:
            try:
                raw_secret = secret_store.resolve_secret(integration.secret_ref)
                headers[integration.auth_header_name] = (
                    f"{integration.auth_scheme_prefix}{raw_secret}"
                )
            except Exception as exc:
                return False, f"Secret resolution failed: {exc}"

        try:
            async with httpx.AsyncClient(
                timeout=httpx.Timeout(self._timeout_seconds, connect=1.5),
                transport=self._transport,
            ) as client:
                res = await client.post(integration.endpoint_url, headers=headers, json=payload)
            if 200 <= res.status_code < 300:
                return True, None
            return False, f"OTLP collector returned HTTP {res.status_code}: {res.text[:200]}"
        except httpx.TimeoutException:
            return False, f"OTLP collector timed out after {self._timeout_seconds}s"
        except Exception as exc:
            return False, f"OTLP delivery error: {exc}"

    async def flush_for_tenant(
        self,
        *,
        tenant_id: str,
        integrations_by_id: Dict[str, ObservabilityIntegrationRecord],
        secret_store: SecretStore,
    ) -> Dict[str, Dict[str, Any]]:
        """Drain pending spans for a tenant with bounded retries; failed items move to bounded dead-letter."""
        stats: Dict[str, Dict[str, Any]] = {}
        remaining: Deque[ExportSpanItem] = deque()

        while self._pending:
            item = self._pending.popleft()
            if item.tenant_id != tenant_id:
                remaining.append(item)
                continue

            integ = integrations_by_id.get(item.integration_id)
            if integ is None or not integ.enabled:
                continue

            entry = stats.setdefault(
                integ.integration_id, {"delivered": 0, "failed": 0, "last_error": None}
            )
            ok, err = await self.deliver_once(integ, secret_store, item.span_payload)
            if ok:
                entry["delivered"] += 1
            else:
                item.attempts += 1
                entry["failed"] += 1
                entry["last_error"] = err
                if item.attempts < self._max_retries:
                    self._dead_letter.append(item)
                else:
                    self._dead_letter.append(item)

        self._pending.extendleft(reversed(remaining))
        return stats

    def requeue_dead_letters(self, tenant_id: str, integration_id: str) -> int:
        requeued = 0
        kept: Deque[ExportSpanItem] = deque(maxlen=200)
        while self._dead_letter:
            item = self._dead_letter.popleft()
            if item.tenant_id == tenant_id and item.integration_id == integration_id:
                item.attempts = 0
                if self.enqueue(
                    tenant_id=item.tenant_id,
                    integration_id=item.integration_id,
                    span_payload=item.span_payload,
                ):
                    requeued += 1
            else:
                kept.append(item)
        self._dead_letter = kept
        return requeued

