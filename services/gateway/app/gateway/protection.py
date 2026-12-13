"""Phase 4 traffic protection: tenant-isolated sliding-window rate limiting, bounded concurrency, and idempotency."""

from __future__ import annotations

import asyncio
import hashlib
import json
import time
from collections import deque
from dataclasses import dataclass
from typing import Any, Deque, Dict, Optional, Tuple

from fastapi import HTTPException, status


@dataclass
class RateLimitResult:
    allowed: bool
    limit: int
    remaining: int
    reset_seconds: int


class SlidingWindowRateLimiter:
    """Tenant- and key-isolated 60-second sliding-window rate limiter."""

    def __init__(self, default_rpm: int = 120) -> None:
        self._default_rpm = default_rpm
        self._buckets: Dict[str, Deque[float]] = {}

    def check_and_record(
        self, bucket_key: str, *, limit_rpm: Optional[int] = None, now: Optional[float] = None
    ) -> RateLimitResult:
        limit = limit_rpm if limit_rpm is not None and limit_rpm > 0 else self._default_rpm
        ts = now if now is not None else time.monotonic()
        cutoff = ts - 60.0

        dq = self._buckets.setdefault(bucket_key, deque())
        while dq and dq[0] <= cutoff:
            dq.popleft()

        if len(dq) >= limit:
            retry_after = max(1, int(60.0 - (ts - dq[0])) + 1)
            return RateLimitResult(
                allowed=False,
                limit=limit,
                remaining=0,
                reset_seconds=retry_after,
            )

        dq.append(ts)
        return RateLimitResult(
            allowed=True,
            limit=limit,
            remaining=max(0, limit - len(dq)),
            reset_seconds=60,
        )


class BoundedConcurrencyGuard:
    """Per-tenant and global in-flight concurrency limiter providing backpressure."""

    def __init__(self, *, max_per_tenant: int = 25, max_global: int = 250) -> None:
        self._max_per_tenant = max_per_tenant
        self._max_global = max_global
        self._global_in_flight = 0
        self._tenant_in_flight: Dict[str, int] = {}
        self._lock = asyncio.Lock()

    async def acquire(self, tenant_id: str) -> None:
        async with self._lock:
            if self._global_in_flight >= self._max_global:
                raise HTTPException(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    detail="Gateway concurrency ceiling reached. Retry shortly.",
                    headers={"Retry-After": "2"},
                )
            current = self._tenant_in_flight.get(tenant_id, 0)
            if current >= self._max_per_tenant:
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="Tenant concurrent request limit exceeded.",
                    headers={"Retry-After": "1"},
                )
            self._global_in_flight += 1
            self._tenant_in_flight[tenant_id] = current + 1

    async def release(self, tenant_id: str) -> None:
        async with self._lock:
            self._global_in_flight = max(0, self._global_in_flight - 1)
            cur = self._tenant_in_flight.get(tenant_id, 0)
            if cur <= 1:
                self._tenant_in_flight.pop(tenant_id, None)
            else:
                self._tenant_in_flight[tenant_id] = cur - 1


@dataclass
class IdempotencyEntry:
    request_hash: str
    response_body: Dict[str, Any]
    created_monotonic: float


class TenantIdempotencyStore:
    """Strictly tenant-scoped, TTL-bounded idempotency store preventing duplicate upstream calls."""

    def __init__(self, *, ttl_seconds: float = 900.0, max_entries: int = 2000) -> None:
        self._ttl_seconds = ttl_seconds
        self._max_entries = max_entries
        self._entries: Dict[str, IdempotencyEntry] = {}

    @staticmethod
    def _make_key(tenant_id: str, endpoint: str, idempotency_key: str) -> str:
        return f"{tenant_id}::{endpoint}::{idempotency_key.strip()}"

    @staticmethod
    def hash_payload(payload: Dict[str, Any]) -> str:
        canonical = json.dumps(payload, sort_keys=True, default=str).encode("utf-8")
        return hashlib.sha256(canonical).hexdigest()

    def _evict_expired(self, now: float) -> None:
        expired = [
            k for k, v in self._entries.items() if (now - v.created_monotonic) > self._ttl_seconds
        ]
        for k in expired:
            del self._entries[k]

    def lookup(
        self, tenant_id: str, endpoint: str, idempotency_key: str, payload_hash: str
    ) -> Optional[Dict[str, Any]]:
        now = time.monotonic()
        self._evict_expired(now)
        key = self._make_key(tenant_id, endpoint, idempotency_key)
        entry = self._entries.get(key)
        if entry is None:
            return None
        if entry.request_hash != payload_hash:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Idempotency-Key was already used with a different request payload.",
            )
        return entry.response_body

    def store(
        self,
        tenant_id: str,
        endpoint: str,
        idempotency_key: str,
        payload_hash: str,
        response_body: Dict[str, Any],
    ) -> None:
        now = time.monotonic()
        self._evict_expired(now)
        if len(self._entries) >= self._max_entries:
            oldest_key = min(self._entries, key=lambda k: self._entries[k].created_monotonic)
            del self._entries[oldest_key]
        key = self._make_key(tenant_id, endpoint, idempotency_key)
        self._entries[key] = IdempotencyEntry(
            request_hash=payload_hash,
            response_body=response_body,
            created_monotonic=now,
        )


class TrafficProtectionController:
    """Unified Phase 4 gateway protection coordinator."""

    def __init__(
        self,
        *,
        default_tenant_rpm: int = 120,
        max_concurrent_per_tenant: int = 25,
        max_concurrent_global: int = 250,
    ) -> None:
        self.rate_limiter = SlidingWindowRateLimiter(default_rpm=default_tenant_rpm)
        self.concurrency = BoundedConcurrencyGuard(
            max_per_tenant=max_concurrent_per_tenant,
            max_global=max_concurrent_global,
        )
        self.idempotency = TenantIdempotencyStore()

    def enforce_rate_limit(
        self, tenant_id: str, subject_id: str, limit_rpm: Optional[int] = None
    ) -> RateLimitResult:
        bucket = f"{tenant_id}::{subject_id}"
        res = self.rate_limiter.check_and_record(bucket, limit_rpm=limit_rpm)
        if not res.allowed:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=f"Rate limit exceeded ({res.limit} requests/min).",
                headers={
                    "Retry-After": str(res.reset_seconds),
                    "X-RateLimit-Limit": str(res.limit),
                    "X-RateLimit-Remaining": "0",
                    "X-RateLimit-Reset": str(res.reset_seconds),
                },
            )
        return res

