"""Phase 11 Prompt Studio (Immutable Versioning & Rollback) and Capability-Enforced Multimodal Engine APIs."""

from __future__ import annotations

from typing import Any, Dict, List

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.auth.dependencies import (
    get_adapter_factory,
    get_circuit_breakers,
    get_repository,
    get_secret_store,
    require_permission,
)
from app.core.secrets import SecretStore
from app.domain.gateway import (
    ChatCompletionRequest,
    ChatCompletionResponse,
    GatewayPrincipal,
    OpenAIChatMessage,
)
from app.domain.models import Permission, TenantContext
from app.domain.platform import (
    MultimodalAnalyzeRequest,
    PromptCreateRequest,
    PromptRecord,
    PromptRenderRequest,
    PromptRollbackRequest,
    PromptVersionCreateRequest,
    PromptVersionRecord,
)
from app.gateway.service import UnifiedGatewayService
from app.providers.registry import ProviderAdapterFactory
from app.rag.processor import render_prompt_template
from app.repositories.base import RouteLLMRepository
from app.routing.circuit_breaker import CircuitBreakerRegistry

router = APIRouter(tags=["Prompt Studio & Multimodal Engine"])


# =============================================================================
# Prompt Studio
# =============================================================================


@router.get("/prompts", response_model=List[PromptRecord])
def list_prompts(
    limit: int = Query(default=50, ge=1, le=100),
    ctx: TenantContext = Depends(require_permission(Permission.PROJECTS_READ)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> List[PromptRecord]:
    return repo.list_prompts(ctx.tenant_id, limit=limit)


@router.post("/prompts", status_code=status.HTTP_201_CREATED)
def create_prompt(
    req: PromptCreateRequest,
    ctx: TenantContext = Depends(require_permission(Permission.PROJECTS_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> Dict[str, Any]:
    prompt, version = repo.create_prompt(ctx.tenant_id, ctx.user.uid, req)
    return {
        "prompt": prompt.model_dump(by_alias=True),
        "version": version.model_dump(by_alias=True),
    }


@router.get("/prompts/{prompt_id}/versions", response_model=List[PromptVersionRecord])
def list_prompt_versions(
    prompt_id: str,
    ctx: TenantContext = Depends(require_permission(Permission.PROJECTS_READ)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> List[PromptVersionRecord]:
    if repo.get_prompt(ctx.tenant_id, prompt_id) is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Prompt not found.")
    return repo.list_prompt_versions(ctx.tenant_id, prompt_id)


@router.post("/prompts/{prompt_id}/versions", status_code=status.HTTP_201_CREATED)
def add_prompt_version(
    prompt_id: str,
    req: PromptVersionCreateRequest,
    ctx: TenantContext = Depends(require_permission(Permission.PROJECTS_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> Dict[str, Any]:
    res = repo.add_prompt_version(ctx.tenant_id, ctx.user.uid, prompt_id, req)
    if res is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Prompt not found.")
    prompt, ver = res
    return {
        "prompt": prompt.model_dump(by_alias=True),
        "version": ver.model_dump(by_alias=True),
    }


@router.post("/prompts/{prompt_id}/rollback", response_model=PromptRecord)
def rollback_prompt(
    prompt_id: str,
    req: PromptRollbackRequest,
    ctx: TenantContext = Depends(require_permission(Permission.PROJECTS_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> PromptRecord:
    updated = repo.rollback_prompt(ctx.tenant_id, ctx.user.uid, prompt_id, req.target_version)
    if updated is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Prompt or target version not found.",
        )
    return updated


@router.post("/prompts/{prompt_id}/render")
def render_prompt(
    prompt_id: str,
    req: PromptRenderRequest,
    ctx: TenantContext = Depends(require_permission(Permission.PROJECTS_READ)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> Dict[str, Any]:
    prompt = repo.get_prompt(ctx.tenant_id, prompt_id)
    if prompt is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Prompt not found.")
    versions = repo.list_prompt_versions(ctx.tenant_id, prompt_id)
    target_ver_num = req.version or prompt.active_version
    ver = next((v for v in versions if v.version == target_ver_num), None)
    if ver is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Version not found.")
    rendered, missing = render_prompt_template(ver.template, req.variables)
    return {
        "promptId": prompt_id,
        "version": ver.version,
        "renderedText": rendered,
        "systemPrompt": ver.system_prompt,
        "missingVariables": missing,
    }


# =============================================================================
# Multimodal Engine (Strict Layer-1 Modality Capability Enforcement)
# =============================================================================


@router.get("/multimodal/capabilities")
def get_multimodal_capabilities(
    ctx: TenantContext = Depends(require_permission(Permission.TENANT_READ)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> Dict[str, List[Dict[str, Any]]]:
    """Group enabled tenant models by verified supported modality."""
    models = repo.list_models(ctx.tenant_id, enabled_only=True, limit=250)
    buckets: Dict[str, List[Dict[str, Any]]] = {
        "text": [],
        "image": [],
        "audio": [],
        "video": [],
        "embedding": [],
    }
    for m in models:
        summary = {
            "entryId": m.entry_id,
            "servingProvider": m.serving_provider.value,
            "modelId": m.model_id,
            "modelFamily": m.model_family.value,
            "contextWindow": m.context_window,
        }
        if "text" in m.modalities:
            buckets["text"].append(summary)
        if m.supports_vision or "image" in m.modalities:
            buckets["image"].append(summary)
        if m.supports_audio or "audio" in m.modalities:
            buckets["audio"].append(summary)
        if m.supports_video or "video" in m.modalities:
            buckets["video"].append(summary)
        if m.supports_embeddings or "embedding" in m.modalities:
            buckets["embedding"].append(summary)
    return buckets


@router.post("/multimodal/analyze", response_model=ChatCompletionResponse)
async def analyze_multimodal(
    req: MultimodalAnalyzeRequest,
    ctx: TenantContext = Depends(require_permission(Permission.GATEWAY_INVOKE)),
    repo: RouteLLMRepository = Depends(get_repository),
    secret_store: SecretStore = Depends(get_secret_store),
    adapter_factory: ProviderAdapterFactory = Depends(get_adapter_factory),
    circuit_breakers: CircuitBreakerRegistry = Depends(get_circuit_breakers),
) -> ChatCompletionResponse:
    """Route a multimodal payload strictly to a capability-verified model (never to text-only)."""
    if not req.media_url and not req.base64_data:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Either mediaUrl or base64Data must be supplied for multimodal analysis.",
        )

    parts: List[Dict[str, Any]] = [{"type": "text", "text": req.prompt}]
    if req.modality == "image":
        parts.append(
            {
                "type": "image_url",
                "image_url": {
                    "url": req.media_url
                    or f"data:{req.mime_type or 'image/png'};base64,{req.base64_data}"
                },
            }
        )
    else:
        parts.append(
            {
                "type": req.modality,
                "url": req.media_url,
                "base64_data": req.base64_data,
                "mime_type": req.mime_type,
            }
        )

    chat_req = ChatCompletionRequest(
        model=req.model,
        messages=[OpenAIChatMessage(role="user", content=parts)],
        max_tokens=req.max_tokens,
        stream=False,
    )
    svc = UnifiedGatewayService(
        repo=repo,
        secret_store=secret_store,
        adapter_factory=adapter_factory,
        circuit_breakers=circuit_breakers,
    )
    principal = GatewayPrincipal(
        tenant_id=ctx.tenant_id,
        auth_mode="firebase_user",
        actor_uid=ctx.user.uid,
        scopes=[p.value for p in ctx.permissions],
    )
    return await svc.execute_chat_completion(principal, chat_req)

