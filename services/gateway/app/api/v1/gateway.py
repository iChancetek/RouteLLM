"""Unified AI Gateway API endpoints with Phase 4 Traffic Protection (rate limits, concurrency, idempotency) and Phase 5 Intelligent Routing."""

from __future__ import annotations

from typing import List, Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Response, status
from fastapi.responses import StreamingResponse

from app.auth.dependencies import (
    get_adapter_factory,
    get_app_settings,
    get_circuit_breakers,
    get_gateway_principal,
    get_otlp_exporter,
    get_readable_principal,
    get_repository,
    get_secret_store,
    get_traffic_protection,
)
from app.core.config import Settings
from app.core.secrets import SecretStore
from app.observability.exporter import BoundedAsyncOTLPExporter
from app.domain.gateway import (
    ChatCompletionRequest,
    ChatCompletionResponse,
    EmbeddingCreateRequest,
    EmbeddingCreateResponse,
    GatewayPrincipal,
    RequestExecutionRecord,
    ResponsesCreateRequest,
    ResponsesCreateResponse,
    UsageMeteringRecord,
)
from app.gateway.protection import TrafficProtectionController
from app.gateway.service import UnifiedGatewayService
from app.providers.registry import ProviderAdapterFactory
from app.repositories.base import RouteLLMRepository
from app.routing.circuit_breaker import CircuitBreakerRegistry

router = APIRouter(tags=["Unified AI Gateway"])


def _build_gateway_service(
    repo: RouteLLMRepository = Depends(get_repository),
    secret_store: SecretStore = Depends(get_secret_store),
    adapter_factory: ProviderAdapterFactory = Depends(get_adapter_factory),
    circuit_breakers: CircuitBreakerRegistry = Depends(get_circuit_breakers),
    otlp_exporter: BoundedAsyncOTLPExporter = Depends(get_otlp_exporter),
    settings: Settings = Depends(get_app_settings),
) -> UnifiedGatewayService:
    return UnifiedGatewayService(
        repo=repo,
        secret_store=secret_store,
        adapter_factory=adapter_factory,
        circuit_breakers=circuit_breakers,
        otlp_exporter=otlp_exporter,
        settings=settings,
    )


@router.post("/chat/completions", response_model=ChatCompletionResponse)
async def create_chat_completion(
    req: ChatCompletionRequest,
    response: Response,
    idempotency_key: Optional[str] = Header(default=None, alias="Idempotency-Key"),
    principal: GatewayPrincipal = Depends(get_gateway_principal),
    protection: TrafficProtectionController = Depends(get_traffic_protection),
    service: UnifiedGatewayService = Depends(_build_gateway_service),
):
    """OpenAI-compatible & provider-neutral chat completions endpoint (Direct + Auto + SSE)."""
    subject_id = principal.api_key_id or principal.actor_uid or "anonymous"
    rl = protection.enforce_rate_limit(
        principal.tenant_id, subject_id, limit_rpm=principal.rate_limit_rpm
    )
    rate_headers = {
        "X-RateLimit-Limit": str(rl.limit),
        "X-RateLimit-Remaining": str(rl.remaining),
        "X-RateLimit-Reset": str(rl.reset_seconds),
    }

    if req.stream:
        await protection.concurrency.acquire(principal.tenant_id)
        try:
            request_id, raw_gen = service.stream_chat_completion(principal, req)
        except Exception:
            await protection.concurrency.release(principal.tenant_id)
            raise

        async def _guarded_stream():
            try:
                async for chunk in raw_gen:
                    yield chunk
            finally:
                await protection.concurrency.release(principal.tenant_id)

        return StreamingResponse(
            _guarded_stream(),
            media_type="text/event-stream",
            headers={
                **rate_headers,
                "X-RouteLLM-Request-Id": request_id,
                "Cache-Control": "no-cache",
                "X-Accel-Buffering": "no",
            },
        )

    for k, v in rate_headers.items():
        response.headers[k] = v

    payload_hash = None
    if idempotency_key:
        payload_hash = protection.idempotency.hash_payload(req.model_dump())
        cached = protection.idempotency.lookup(
            principal.tenant_id, "/v1/chat/completions", idempotency_key, payload_hash
        )
        if cached is not None:
            response.headers["X-Idempotency-Replayed"] = "true"
            return ChatCompletionResponse.model_validate(cached)

    await protection.concurrency.acquire(principal.tenant_id)
    try:
        result = await service.execute_chat_completion(principal, req)
    finally:
        await protection.concurrency.release(principal.tenant_id)

    if idempotency_key and payload_hash:
        protection.idempotency.store(
            principal.tenant_id,
            "/v1/chat/completions",
            idempotency_key,
            payload_hash,
            result.model_dump(),
        )
    return result


@router.post("/responses", response_model=ResponsesCreateResponse)
async def create_response(
    req: ResponsesCreateRequest,
    response: Response,
    idempotency_key: Optional[str] = Header(default=None, alias="Idempotency-Key"),
    principal: GatewayPrincipal = Depends(get_gateway_principal),
    protection: TrafficProtectionController = Depends(get_traffic_protection),
    service: UnifiedGatewayService = Depends(_build_gateway_service),
):
    """Responses-API-compatible unified execution endpoint (Direct + Auto + SSE + Vision)."""
    subject_id = principal.api_key_id or principal.actor_uid or "anonymous"
    rl = protection.enforce_rate_limit(
        principal.tenant_id, subject_id, limit_rpm=principal.rate_limit_rpm
    )
    rate_headers = {
        "X-RateLimit-Limit": str(rl.limit),
        "X-RateLimit-Remaining": str(rl.remaining),
        "X-RateLimit-Reset": str(rl.reset_seconds),
    }

    if req.stream:
        await protection.concurrency.acquire(principal.tenant_id)
        try:
            request_id, raw_gen = service.stream_responses(principal, req)
        except Exception:
            await protection.concurrency.release(principal.tenant_id)
            raise

        async def _guarded_resp_stream():
            try:
                async for chunk in raw_gen:
                    yield chunk
            finally:
                await protection.concurrency.release(principal.tenant_id)

        return StreamingResponse(
            _guarded_resp_stream(),
            media_type="text/event-stream",
            headers={
                **rate_headers,
                "X-RouteLLM-Request-Id": request_id,
                "Cache-Control": "no-cache",
                "X-Accel-Buffering": "no",
            },
        )

    for k, v in rate_headers.items():
        response.headers[k] = v

    payload_hash = None
    if idempotency_key:
        payload_hash = protection.idempotency.hash_payload(req.model_dump())
        cached = protection.idempotency.lookup(
            principal.tenant_id, "/v1/responses", idempotency_key, payload_hash
        )
        if cached is not None:
            response.headers["X-Idempotency-Replayed"] = "true"
            return ResponsesCreateResponse.model_validate(cached)

    await protection.concurrency.acquire(principal.tenant_id)
    try:
        result = await service.execute_responses(principal, req)
    finally:
        await protection.concurrency.release(principal.tenant_id)

    if idempotency_key and payload_hash:
        protection.idempotency.store(
            principal.tenant_id,
            "/v1/responses",
            idempotency_key,
            payload_hash,
            result.model_dump(),
        )
    return result


@router.post("/embeddings", response_model=EmbeddingCreateResponse)
async def create_embeddings(
    req: EmbeddingCreateRequest,
    response: Response,
    idempotency_key: Optional[str] = Header(default=None, alias="Idempotency-Key"),
    principal: GatewayPrincipal = Depends(get_gateway_principal),
    protection: TrafficProtectionController = Depends(get_traffic_protection),
    service: UnifiedGatewayService = Depends(_build_gateway_service),
) -> EmbeddingCreateResponse:
    """Provider-neutral embeddings endpoint with rate limiting and idempotency."""
    subject_id = principal.api_key_id or principal.actor_uid or "anonymous"
    rl = protection.enforce_rate_limit(
        principal.tenant_id, subject_id, limit_rpm=principal.rate_limit_rpm
    )
    response.headers["X-RateLimit-Limit"] = str(rl.limit)
    response.headers["X-RateLimit-Remaining"] = str(rl.remaining)

    payload_hash = None
    if idempotency_key:
        payload_hash = protection.idempotency.hash_payload(req.model_dump())
        cached = protection.idempotency.lookup(
            principal.tenant_id, "/v1/embeddings", idempotency_key, payload_hash
        )
        if cached is not None:
            response.headers["X-Idempotency-Replayed"] = "true"
            return EmbeddingCreateResponse.model_validate(cached)

    await protection.concurrency.acquire(principal.tenant_id)
    try:
        result = await service.execute_embeddings(principal, req)
    finally:
        await protection.concurrency.release(principal.tenant_id)

    if idempotency_key and payload_hash:
        protection.idempotency.store(
            principal.tenant_id,
            "/v1/embeddings",
            idempotency_key,
            payload_hash,
            result.model_dump(),
        )
    return result


@router.get("/requests", response_model=List[RequestExecutionRecord])
def list_request_traces(
    limit: int = Query(default=100, ge=1, le=500),
    principal: GatewayPrincipal = Depends(get_readable_principal),
    repo: RouteLLMRepository = Depends(get_repository),
) -> List[RequestExecutionRecord]:
    """List recent persisted execution & routing decision records strictly within the caller's tenant."""
    return repo.list_request_records(principal.tenant_id, limit=limit)


@router.get("/requests/{request_id}", response_model=RequestExecutionRecord)
def get_request_trace(
    request_id: str,
    principal: GatewayPrincipal = Depends(get_readable_principal),
    repo: RouteLLMRepository = Depends(get_repository),
) -> RequestExecutionRecord:
    """Inspect a persisted execution & routing decision record strictly within the caller's tenant."""
    rec = repo.get_request_record(principal.tenant_id, request_id)
    if rec is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Request not found.")
    return rec


@router.get("/usage", response_model=List[UsageMeteringRecord])
def list_usage(
    limit: int = Query(default=100, ge=1, le=500),
    principal: GatewayPrincipal = Depends(get_readable_principal),
    repo: RouteLLMRepository = Depends(get_repository),
) -> List[UsageMeteringRecord]:
    """List tenant-scoped Firestore usage metering records."""
    return repo.list_usage_records(principal.tenant_id, limit=limit)
