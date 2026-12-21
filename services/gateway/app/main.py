"""RouteLLM Unified AI Gateway & Multi-Tenant Control Plane FastAPI application."""

from __future__ import annotations

import uuid
from typing import Any, Callable, Dict, Optional

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api.v1 import (
    api_keys,
    applications,
    billing,
    files,
    gateway,
    governance,
    health,
    integrations,
    intelligence,
    mcp,
    models,
    orchestration,
    overview,
    projects,
    providers,
    rag,
    routing,
    studio,
    tenants,
)
from app.core.config import Settings, get_settings
from app.core.firebase import get_firestore_client, verify_firebase_id_token
from app.core.secrets import GoogleSecretManagerStore, LocalEncryptedSecretStore, SecretStore
from app.gateway.protection import TrafficProtectionController
from app.observability.exporter import BoundedAsyncOTLPExporter
from app.providers.registry import ProviderAdapterFactory
from app.repositories.base import RouteLLMRepository
from app.repositories.firestore_repo import FirestoreRouteLLMRepository
from app.routing.circuit_breaker import CircuitBreakerRegistry


def create_app(
    *,
    repository: Optional[RouteLLMRepository] = None,
    token_verifier: Optional[Callable[[str], Dict[str, Any]]] = None,
    secret_store: Optional[SecretStore] = None,
    adapter_factory: Optional[ProviderAdapterFactory] = None,
    circuit_breakers: Optional[CircuitBreakerRegistry] = None,
    traffic_protection: Optional[TrafficProtectionController] = None,
    otlp_exporter: Optional[BoundedAsyncOTLPExporter] = None,
    settings: Optional[Settings] = None,
) -> FastAPI:
    cfg = settings or get_settings()

    application = FastAPI(
        title="RouteLLM Enterprise AI Gateway",
        version=cfg.service_version,
        description=(
            "Firebase-first, multi-tenant, provider-neutral AI model routing, "
            "orchestration, and intelligence platform by ChanceTEK LLC."
        ),
        openapi_url="/v1/openapi.json",
        docs_url="/v1/docs",
    )

    application.add_middleware(
        CORSMiddleware,
        allow_origins=cfg.cors_origins,
        allow_origin_regex=cfg.cors_origin_regex,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @application.middleware("http")
    async def attach_security_and_trace_headers(request: Request, call_next):
        request_id = request.headers.get("X-Request-Id") or f"req_{uuid.uuid4().hex}"

        # Phase 4: Optional Cloudflare Origin Lock (exempt health probe)
        if cfg.edge_shared_secret and request.url.path != "/v1/health":
            incoming_secret = request.headers.get("X-RouteLLM-Edge-Secret")
            if incoming_secret != cfg.edge_shared_secret:
                return JSONResponse(
                    status_code=403,
                    content={"detail": "Direct origin access blocked by edge security policy."},
                    headers={"X-Request-Id": request_id},
                )

        # Phase 4: Request payload size ceiling before parsing
        content_length = request.headers.get("content-length")
        if content_length:
            try:
                if int(content_length) > cfg.max_request_body_bytes:
                    return JSONResponse(
                        status_code=413,
                        content={"detail": "Request payload exceeds gateway size limit."},
                        headers={"X-Request-Id": request_id},
                    )
            except ValueError:
                pass

        response = await call_next(request)
        response.headers["X-Request-Id"] = request_id
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Cache-Control"] = "no-store"
        return response

    if repository is not None:
        application.state.repository = repository
    else:
        db = get_firestore_client(cfg)
        application.state.repository = FirestoreRouteLLMRepository(db)

    application.state.token_verifier = token_verifier or verify_firebase_id_token

    if secret_store is not None:
        application.state.secret_store = secret_store
    elif cfg.use_gcp_secret_manager and cfg.firebase_project_id:
        application.state.secret_store = GoogleSecretManagerStore(cfg.firebase_project_id)
    else:
        application.state.secret_store = LocalEncryptedSecretStore(cfg.api_key_pepper)

    application.state.adapter_factory = adapter_factory or ProviderAdapterFactory()
    application.state.circuit_breakers = circuit_breakers or CircuitBreakerRegistry()
    application.state.traffic_protection = traffic_protection or TrafficProtectionController(
        default_tenant_rpm=cfg.default_tenant_rpm,
        max_concurrent_per_tenant=cfg.max_concurrent_per_tenant,
        max_concurrent_global=cfg.max_concurrent_global,
    )
    application.state.settings = cfg
    application.state.otlp_exporter = otlp_exporter or BoundedAsyncOTLPExporter()

    v1_prefix = "/v1"
    application.include_router(health.router, prefix=v1_prefix)
    application.include_router(tenants.router, prefix=v1_prefix)
    application.include_router(projects.router, prefix=v1_prefix)
    application.include_router(applications.router, prefix=v1_prefix)
    application.include_router(api_keys.router, prefix=v1_prefix)
    application.include_router(files.router, prefix=v1_prefix)
    application.include_router(overview.router, prefix=v1_prefix)
    application.include_router(providers.router, prefix=v1_prefix)
    application.include_router(models.router, prefix=v1_prefix)
    application.include_router(gateway.router, prefix=v1_prefix)
    application.include_router(routing.router, prefix=v1_prefix)
    application.include_router(intelligence.router, prefix=v1_prefix)
    application.include_router(billing.router, prefix=v1_prefix)
    application.include_router(rag.router, prefix=v1_prefix)
    application.include_router(studio.router, prefix=v1_prefix)
    application.include_router(orchestration.router, prefix=v1_prefix)
    application.include_router(mcp.router, prefix=v1_prefix)
    application.include_router(governance.router, prefix=v1_prefix)
    application.include_router(integrations.router, prefix=v1_prefix)

    return application


def _build_default_app() -> FastAPI:
    # Lazily allow importing create_app in tests without initializing live Firebase credentials
    return create_app()


if __name__ != "tests":
    try:
        app = _build_default_app()
    except Exception:
        # In environments without live ADC/env credentials during static import,
        # callers invoke create_app(...) explicitly or uvicorn runs with env configured.
        app = None  # type: ignore[assignment]

