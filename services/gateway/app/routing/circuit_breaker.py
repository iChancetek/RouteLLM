"""Per-candidate circuit breakers and sliding-window telemetry tracker."""

from __future__ import annotations

import threading
import time
from collections import deque
from dataclasses import dataclass, field
from typing import Deque, Dict, List, Optional, Tuple

from app.domain.providers import ServingProvider
from app.domain.routing import CircuitBreakerSnapshot, CircuitState


@dataclass
class _CandidateCircuit:
    tenant_id: str
    connection_id: str
    serving_provider: ServingProvider
    model_id: str
    state: CircuitState = CircuitState.HEALTHY
    consecutive_failures: int = 0
    opened_at: Optional[float] = None
    last_error_kind: Optional[str] = None
    outcomes: Deque[bool] = field(default_factory=lambda: deque(maxlen=20))
    latencies_ms: Deque[float] = field(default_factory=lambda: deque(maxlen=20))


class CircuitBreakerRegistry:
    """Tracks circuit state (healthy -> degraded -> open -> half_open) per (tenant, connection, model)."""

    def __init__(
        self,
        *,
        failure_threshold: int = 3,
        degraded_threshold: int = 1,
        cooldown_seconds: float = 30.0,
    ) -> None:
        self._failure_threshold = failure_threshold
        self._degraded_threshold = degraded_threshold
        self._cooldown_seconds = cooldown_seconds
        self._circuits: Dict[Tuple[str, str, str], _CandidateCircuit] = {}
        self._rr_lock = threading.Lock()
        self._rr_counters: Dict[str, int] = {}

    def next_round_robin_offset(self, key: str, pool_size: int) -> int:
        """Return the next thread-safe round-robin index for load balancing tied healthy endpoints."""
        if pool_size <= 1:
            return 0
        with self._rr_lock:
            current = self._rr_counters.get(key, 0)
            self._rr_counters[key] = current + 1
            return current % pool_size

    def _get(
        self,
        tenant_id: str,
        connection_id: str,
        serving_provider: ServingProvider,
        model_id: str,
    ) -> _CandidateCircuit:
        key = (tenant_id, connection_id, model_id)
        if key not in self._circuits:
            self._circuits[key] = _CandidateCircuit(
                tenant_id=tenant_id,
                connection_id=connection_id,
                serving_provider=serving_provider,
                model_id=model_id,
            )
        return self._circuits[key]

    def get_state(
        self,
        tenant_id: str,
        connection_id: str,
        serving_provider: ServingProvider,
        model_id: str,
        *,
        now: Optional[float] = None,
    ) -> CircuitState:
        key = (tenant_id, connection_id, model_id)
        circuit = self._circuits.get(key)
        if circuit is None:
            return CircuitState.HEALTHY
        if circuit.state == CircuitState.OPEN and circuit.opened_at is not None:
            ts = now if now is not None else time.monotonic()
            if (ts - circuit.opened_at) >= self._cooldown_seconds:
                circuit.state = CircuitState.HALF_OPEN
        return circuit.state

    def get_avg_latency_ms(
        self, tenant_id: str, connection_id: str, model_id: str
    ) -> Optional[float]:
        circuit = self._circuits.get((tenant_id, connection_id, model_id))
        if not circuit or not circuit.latencies_ms:
            return None
        return round(sum(circuit.latencies_ms) / len(circuit.latencies_ms), 2)

    def record_success(
        self,
        tenant_id: str,
        connection_id: str,
        serving_provider: ServingProvider,
        model_id: str,
        *,
        latency_ms: float,
    ) -> CircuitState:
        circuit = self._get(tenant_id, connection_id, serving_provider, model_id)
        circuit.consecutive_failures = 0
        circuit.opened_at = None
        circuit.last_error_kind = None
        circuit.outcomes.append(True)
        circuit.latencies_ms.append(latency_ms)
        circuit.state = CircuitState.HEALTHY
        return circuit.state

    def record_failure(
        self,
        tenant_id: str,
        connection_id: str,
        serving_provider: ServingProvider,
        model_id: str,
        *,
        error_kind: str,
        retryable: bool = True,
        now: Optional[float] = None,
    ) -> CircuitState:
        circuit = self._get(tenant_id, connection_id, serving_provider, model_id)
        circuit.outcomes.append(False)
        circuit.last_error_kind = error_kind

        # Only provider-side / transient failures trip circuit breakers; bad client requests do not.
        if not retryable and error_kind not in ("auth_error", "network_error", "timeout", "server_error"):
            return circuit.state

        circuit.consecutive_failures += 1
        ts = now if now is not None else time.monotonic()

        if circuit.state == CircuitState.HALF_OPEN:
            circuit.state = CircuitState.OPEN
            circuit.opened_at = ts
        elif circuit.consecutive_failures >= self._failure_threshold:
            circuit.state = CircuitState.OPEN
            circuit.opened_at = ts
        elif circuit.consecutive_failures >= self._degraded_threshold:
            circuit.state = CircuitState.DEGRADED
        return circuit.state

    def list_snapshots(
        self, tenant_id: str, *, now: Optional[float] = None
    ) -> List[CircuitBreakerSnapshot]:
        out: List[CircuitBreakerSnapshot] = []
        for circuit in self._circuits.values():
            if circuit.tenant_id != tenant_id:
                continue
            state = self.get_state(
                circuit.tenant_id,
                circuit.connection_id,
                circuit.serving_provider,
                circuit.model_id,
                now=now,
            )
            total = len(circuit.outcomes)
            failures = sum(1 for ok in circuit.outcomes if not ok)
            avg_lat = (
                round(sum(circuit.latencies_ms) / len(circuit.latencies_ms), 2)
                if circuit.latencies_ms
                else None
            )
            out.append(
                CircuitBreakerSnapshot(
                    tenantId=circuit.tenant_id,
                    connectionId=circuit.connection_id,
                    servingProvider=circuit.serving_provider,
                    modelId=circuit.model_id,
                    state=state,
                    consecutiveFailures=circuit.consecutive_failures,
                    totalRequests=total,
                    errorRate=round(failures / total, 4) if total else 0.0,
                    avgLatencyMs=avg_lat,
                    lastErrorKind=circuit.last_error_kind,
                )
            )
        return out

