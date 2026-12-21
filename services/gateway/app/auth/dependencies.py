"""FastAPI authentication, independent tenant authorization, and RBAC dependencies."""

from __future__ import annotations

from typing import Callable, Dict, Any, Optional

from fastapi import Depends, Header, HTTPException, Request, status

from app.auth.api_keys import API_KEY_SCHEME_PREFIX, hash_api_key
from app.auth.rbac import has_permission, resolve_permissions
from app.core.config import Settings, get_settings
from app.core.secrets import SecretStore
from app.domain.gateway import GatewayPrincipal
from app.domain.models import (
    ApiKeyContext,
    AuthenticatedUser,
    MemberStatus,
    Permission,
    TenantContext,
)
from app.gateway.protection import TrafficProtectionController
from app.observability.exporter import BoundedAsyncOTLPExporter
from app.providers.registry import ProviderAdapterFactory
from app.repositories.base import RouteLLMRepository
from app.routing.circuit_breaker import CircuitBreakerRegistry


def get_app_settings(request: Request) -> Settings:
    cfg = getattr(request.app.state, "settings", None)
    return cfg if isinstance(cfg, Settings) else get_settings()


def get_traffic_protection(request: Request) -> TrafficProtectionController:
    ctrl = getattr(request.app.state, "traffic_protection", None)
    if ctrl is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Traffic protection controller is not initialized.",
        )
    return ctrl


def get_otlp_exporter(request: Request) -> BoundedAsyncOTLPExporter:
    exp = getattr(request.app.state, "otlp_exporter", None)
    if exp is None:
        exp = BoundedAsyncOTLPExporter()
        request.app.state.otlp_exporter = exp
    return exp


def get_circuit_breakers(request: Request) -> CircuitBreakerRegistry:
    cb = getattr(request.app.state, "circuit_breakers", None)
    if cb is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Circuit breaker registry is not initialized.",
        )
    return cb


def get_secret_store(request: Request) -> SecretStore:
    store = getattr(request.app.state, "secret_store", None)
    if store is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Secret store is not initialized.",
        )
    return store


def get_adapter_factory(request: Request) -> ProviderAdapterFactory:
    factory = getattr(request.app.state, "adapter_factory", None)
    if factory is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Provider adapter factory is not initialized.",
        )
    return factory


def get_repository(request: Request) -> RouteLLMRepository:
    repo = getattr(request.app.state, "repository", None)
    if repo is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Persistence repository is not initialized.",
        )
    return repo


def get_token_verifier(request: Request) -> Callable[[str], Dict[str, Any]]:
    verifier = getattr(request.app.state, "token_verifier", None)
    if verifier is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Authentication verifier is not initialized.",
        )
    return verifier


def _extract_bearer_token(authorization: Optional[str]) -> str:
    if not authorization:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing Authorization header.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    parts = authorization.split(" ", 1)
    if len(parts) != 2 or parts[0].lower() != "bearer" or not parts[1].strip():
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid Authorization header format. Expected 'Bearer <token>'.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return parts[1].strip()


def get_current_user(
    authorization: Optional[str] = Header(default=None),
    token_verifier: Callable[[str], Dict[str, Any]] = Depends(get_token_verifier),
) -> AuthenticatedUser:
    """Verify Firebase Authentication ID token via Firebase Admin SDK."""
    token = _extract_bearer_token(authorization)
    if token.startswith(API_KEY_SCHEME_PREFIX):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Firebase ID token required for control plane endpoints.",
        )
    try:
        claims = token_verifier(token)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=f"Invalid or revoked Firebase ID token: {exc}",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc

    uid = claims.get("uid") or claims.get("sub")
    if not uid:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token missing required Firebase UID claim.",
        )

    cfg = get_settings()
    email = claims.get("email")
    is_admin_by_email = bool(
        isinstance(email, str) and email.strip().lower() in cfg.platform_admin_emails
    )
    return AuthenticatedUser(
        uid=str(uid),
        email=email,
        display_name=claims.get("name"),
        email_verified=bool(claims.get("email_verified", False)),
        is_platform_admin=bool(claims.get("routellm_platform_admin", False)) or is_admin_by_email,
    )


def get_tenant_context(
    user: AuthenticatedUser = Depends(get_current_user),
    x_tenant_id: Optional[str] = Header(default=None, alias="X-Tenant-Id"),
    repo: RouteLLMRepository = Depends(get_repository),
) -> TenantContext:
    """Independently verify active tenant membership and role permissions server-side.

    CRITICAL: Never trusts X-Tenant-Id from the client without verifying membership
    in Firestore tenants/{tenantId}/members/{uid}.
    """
    target_tenant_id = (x_tenant_id or f"personal_{user.uid}").strip()
    if not target_tenant_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid tenant identifier.",
        )

    tenant = repo.get_tenant(target_tenant_id)
    member = repo.get_member(target_tenant_id, user.uid)

    # Return 403 identically for missing tenant or non-membership to prevent tenant enumeration.
    if tenant is None or member is None or member.status != MemberStatus.ACTIVE:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: authenticated user is not an active member of this tenant.",
        )

    if tenant.status != "active":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tenant account is suspended.",
        )

    permissions = resolve_permissions(member.role, member.custom_permissions)
    return TenantContext(
        tenant_id=tenant.tenant_id,
        tenant_type=tenant.type,
        user=user,
        role=member.role,
        permissions=permissions,
    )


def require_permission(required: Permission) -> Callable[..., TenantContext]:
    """Dependency factory enforcing fine-grained RBAC permissions within verified TenantContext."""

    def _checker(ctx: TenantContext = Depends(get_tenant_context)) -> TenantContext:
        if not has_permission(ctx.permissions, required):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Insufficient permissions: '{required.value}' is required.",
            )
        return ctx

    return _checker


def authenticate_gateway_api_key(
    authorization: Optional[str] = Header(default=None),
    repo: RouteLLMRepository = Depends(get_repository),
    settings: Settings = Depends(get_settings),
) -> ApiKeyContext:
    """Resolve and validate a RouteLLM API key strictly to its owning tenant and scopes."""
    raw_key = _extract_bearer_token(authorization)
    if not raw_key.startswith(API_KEY_SCHEME_PREFIX):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Valid RouteLLM API key required.",
        )

    key_hash = hash_api_key(raw_key, settings.api_key_pepper)
    key_ctx = repo.resolve_api_key_by_hash(key_hash)
    if key_ctx is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or revoked API key.",
        )
    return key_ctx


def get_gateway_principal(
    authorization: Optional[str] = Header(default=None),
    x_tenant_id: Optional[str] = Header(default=None, alias="X-Tenant-Id"),
    repo: RouteLLMRepository = Depends(get_repository),
    token_verifier: Callable[[str], Dict[str, Any]] = Depends(get_token_verifier),
    settings: Settings = Depends(get_settings),
) -> GatewayPrincipal:
    """Authenticate unified gateway callers via EITHER a RouteLLM API key OR Firebase ID token.

    Enforces strict tenant binding and required invoke permissions for both modes.
    """
    token = _extract_bearer_token(authorization)

    if token.startswith(API_KEY_SCHEME_PREFIX):
        key_hash = hash_api_key(token, settings.api_key_pepper)
        key_ctx = repo.resolve_api_key_by_hash(key_hash)
        if key_ctx is None:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid or revoked API key.",
            )
        if "gateway:invoke" not in key_ctx.scopes and "*" not in key_ctx.scopes:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="API key lacks 'gateway:invoke' scope.",
            )
        # Never allow an API key to cross into another tenant via X-Tenant-Id header
        if x_tenant_id and x_tenant_id.strip() != key_ctx.tenant_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="API key is not authorized for the requested tenant.",
            )
        return GatewayPrincipal(
            tenant_id=key_ctx.tenant_id,
            auth_mode="api_key",
            api_key_id=key_ctx.key_id,
            scopes=key_ctx.scopes,
            allowed_models=key_ctx.allowed_models,
            allowed_providers=key_ctx.allowed_providers,
            application_ids=key_ctx.application_ids,
            project_ids=key_ctx.project_ids,
            rate_limit_rpm=key_ctx.rate_limit_rpm,
            budget_limit_usd=key_ctx.budget_limit_usd,
        )

    # Firebase ID token path (Console / Playground / First-party UI)
    user = get_current_user(authorization=authorization, token_verifier=token_verifier)
    ctx = get_tenant_context(user=user, x_tenant_id=x_tenant_id, repo=repo)
    if not has_permission(ctx.permissions, Permission.GATEWAY_INVOKE):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Insufficient permissions: 'gateway:invoke' is required.",
        )
    return GatewayPrincipal(
        tenant_id=ctx.tenant_id,
        auth_mode="firebase_user",
        actor_uid=ctx.user.uid,
        scopes=[p.value for p in ctx.permissions],
    )


def get_readable_principal(
    authorization: Optional[str] = Header(default=None),
    x_tenant_id: Optional[str] = Header(default=None, alias="X-Tenant-Id"),
    repo: RouteLLMRepository = Depends(get_repository),
    token_verifier: Callable[[str], Dict[str, Any]] = Depends(get_token_verifier),
    settings: Settings = Depends(get_settings),
) -> GatewayPrincipal:
    """Allow read-only model catalog & request inspection via API key or authenticated member."""
    token = _extract_bearer_token(authorization)
    if token.startswith(API_KEY_SCHEME_PREFIX):
        key_hash = hash_api_key(token, settings.api_key_pepper)
        key_ctx = repo.resolve_api_key_by_hash(key_hash)
        if key_ctx is None:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid or revoked API key.",
            )
        if x_tenant_id and x_tenant_id.strip() != key_ctx.tenant_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="API key is not authorized for the requested tenant.",
            )
        return GatewayPrincipal(
            tenant_id=key_ctx.tenant_id,
            auth_mode="api_key",
            api_key_id=key_ctx.key_id,
            scopes=key_ctx.scopes,
            allowed_models=key_ctx.allowed_models,
            allowed_providers=key_ctx.allowed_providers,
            application_ids=key_ctx.application_ids,
            project_ids=key_ctx.project_ids,
        )

    user = get_current_user(authorization=authorization, token_verifier=token_verifier)
    ctx = get_tenant_context(user=user, x_tenant_id=x_tenant_id, repo=repo)
    return GatewayPrincipal(
        tenant_id=ctx.tenant_id,
        auth_mode="firebase_user",
        actor_uid=ctx.user.uid,
        scopes=[p.value for p in ctx.permissions],
    )

