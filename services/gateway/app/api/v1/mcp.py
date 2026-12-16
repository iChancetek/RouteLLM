"""Central MCP Tool Gateway: Governed Model Context Protocol registration, discovery & tool routing.

Allows teams to register remote or private MCP servers behind RouteLLM, store auth secrets
exclusively in Secret Manager, enforce virtual-key & agent allowlists, rate-limit tool calls,
and audit every MCP invocation in Cloud Firestore.
"""

from __future__ import annotations

import time
import uuid
from typing import Any, Dict, List, Optional

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Response, status

from app.auth.dependencies import (
    get_gateway_principal,
    get_readable_principal,
    get_repository,
    get_secret_store,
    get_traffic_protection,
    require_permission,
)
from app.core.secrets import SecretStore, mask_secret
from app.domain.enterprise import (
    McpServerCreateRequest,
    McpServerRecord,
    McpToolDescriptor,
    McpToolInvokeRequest,
    McpToolInvokeResponse,
)
from app.domain.gateway import GatewayPrincipal
from app.domain.models import Permission, TenantContext, utc_now
from app.gateway.protection import TrafficProtectionController
from app.repositories.base import RouteLLMRepository

router = APIRouter(prefix="/mcp", tags=["MCP Gateway"])


def _build_mcp_headers(
    server: McpServerRecord, secret_store: SecretStore
) -> Dict[str, str]:
    headers: Dict[str, str] = {
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream",
    }
    if server.secret_ref:
        raw_secret = secret_store.resolve_secret(server.secret_ref)
        headers[server.auth_header_name] = f"{server.auth_scheme_prefix}{raw_secret}"
    return headers


@router.get("/servers", response_model=List[McpServerRecord])
def list_mcp_servers(
    limit: int = Query(default=50, ge=1, le=100),
    principal: GatewayPrincipal = Depends(get_readable_principal),
    repo: RouteLLMRepository = Depends(get_repository),
) -> List[McpServerRecord]:
    """List tenant-scoped MCP servers (accessible by both console users and virtual API keys)."""
    return repo.list_mcp_servers(principal.tenant_id, limit=limit)


@router.post("/servers", response_model=McpServerRecord, status_code=status.HTTP_201_CREATED)
def register_mcp_server(
    req: McpServerCreateRequest,
    ctx: TenantContext = Depends(require_permission(Permission.APPLICATIONS_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
    secret_store: SecretStore = Depends(get_secret_store),
) -> McpServerRecord:
    """Register a governed MCP server behind RouteLLM (credentials stored in Secret Store, never Firestore)."""
    server_id = f"mcp_{uuid.uuid4().hex[:14]}"
    secret_ref: Optional[str] = None
    masked = "none"
    if req.api_key and req.api_key.strip():
        clean_key = req.api_key.strip()
        secret_ref = secret_store.store_secret(
            tenant_id=ctx.tenant_id,
            connection_id=server_id,
            secret_value=clean_key,
        )
        masked = mask_secret(clean_key)

    now = utc_now()
    rec = McpServerRecord(
        serverId=server_id,
        tenantId=ctx.tenant_id,
        name=req.name.strip(),
        description=req.description.strip(),
        endpointUrl=req.endpoint_url.strip(),
        transport=req.transport,
        authHeaderName=req.auth_header_name.strip() or "Authorization",
        authSchemePrefix=req.auth_scheme_prefix,
        secretRef=secret_ref,
        maskedKey=masked,
        allowedTools=[t.strip() for t in req.allowed_tools if t.strip()],
        allowedAgentIds=[a.strip() for a in req.allowed_agent_ids if a.strip()],
        rateLimitRpm=req.rate_limit_rpm,
        enabled=req.enabled,
        createdBy=ctx.user.uid,
        createdAt=now,
        updatedAt=now,
    )
    return repo.upsert_mcp_server(ctx.tenant_id, ctx.user.uid, rec)


@router.delete("/servers/{server_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_mcp_server(
    server_id: str,
    ctx: TenantContext = Depends(require_permission(Permission.APPLICATIONS_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
    secret_store: SecretStore = Depends(get_secret_store),
) -> Response:
    deleted = repo.delete_mcp_server(ctx.tenant_id, ctx.user.uid, server_id)
    if deleted is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="MCP server not found.")
    if deleted.secret_ref:
        try:
            secret_store.delete_secret(deleted.secret_ref)
        except Exception:
            pass
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/servers/{server_id}/discover", response_model=McpServerRecord)
async def discover_mcp_tools(
    server_id: str,
    ctx: TenantContext = Depends(require_permission(Permission.APPLICATIONS_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
    secret_store: SecretStore = Depends(get_secret_store),
) -> McpServerRecord:
    """Send MCP JSON-RPC 2.0 `tools/list` to the upstream MCP server and persist discovered tools."""
    server = repo.get_mcp_server(ctx.tenant_id, server_id)
    if server is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="MCP server not found.")

    headers = _build_mcp_headers(server, secret_store)
    rpc_payload = {"jsonrpc": "2.0", "id": f"disc_{uuid.uuid4().hex[:8]}", "method": "tools/list", "params": {}}

    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            res = await client.post(server.endpoint_url, headers=headers, json=rpc_payload)
            res.raise_for_status()
            body = res.json()
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"MCP tools/list failed for '{server.name}': {exc}",
        ) from exc

    raw_tools = (body.get("result") or {}).get("tools") or body.get("tools") or []
    descriptors: List[McpToolDescriptor] = []
    for item in raw_tools:
        if not isinstance(item, dict) or not item.get("name"):
            continue
        descriptors.append(
            McpToolDescriptor(
                name=str(item["name"]),
                description=str(item.get("description") or ""),
                inputSchema=item.get("inputSchema") or item.get("input_schema") or {},
            )
        )

    updated = repo.record_mcp_invocation(
        ctx.tenant_id, server_id, discovered_tools=descriptors, increment_invocations=False
    )
    return updated or server


@router.post("/servers/{server_id}/invoke", response_model=McpToolInvokeResponse)
async def invoke_mcp_tool(
    server_id: str,
    req: McpToolInvokeRequest,
    principal: GatewayPrincipal = Depends(get_gateway_principal),
    protection: TrafficProtectionController = Depends(get_traffic_protection),
    repo: RouteLLMRepository = Depends(get_repository),
    secret_store: SecretStore = Depends(get_secret_store),
) -> McpToolInvokeResponse:
    """Governed MCP Tool Proxy: authenticates virtual API key or user, enforces tool/agent allowlists & RPM limits, proxies JSON-RPC 2.0 `tools/call`."""
    server = repo.get_mcp_server(principal.tenant_id, server_id)
    if server is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="MCP server not found.")
    if not server.enabled:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="MCP server is disabled.")

    # Enforce per-server / per-key RPM rate limits
    subject_id = f"mcp:{server_id}:{principal.api_key_id or principal.actor_uid or 'anon'}"
    effective_rpm = min(
        [r for r in (server.rate_limit_rpm, principal.rate_limit_rpm) if r is not None] or [60]
    )
    protection.enforce_rate_limit(principal.tenant_id, subject_id, limit_rpm=effective_rpm)

    # Enforce tool & agent allowlists
    if server.allowed_tools and req.tool_name not in server.allowed_tools:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Tool '{req.tool_name}' is not in MCP server '{server.name}' allowlist.",
        )
    if server.allowed_agent_ids:
        if not req.agent_id or req.agent_id not in server.allowed_agent_ids:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Agent '{req.agent_id or 'unspecified'}' is not authorized for MCP server '{server.name}'.",
            )

    headers = _build_mcp_headers(server, secret_store)
    rpc_payload = {
        "jsonrpc": "2.0",
        "id": f"call_{uuid.uuid4().hex[:10]}",
        "method": "tools/call",
        "params": {"name": req.tool_name, "arguments": req.arguments},
    }

    started = time.perf_counter()
    try:
        async with httpx.AsyncClient(timeout=25.0) as client:
            res = await client.post(server.endpoint_url, headers=headers, json=rpc_payload)
            res.raise_for_status()
            body: Dict[str, Any] = res.json()
        latency_ms = round((time.perf_counter() - started) * 1000.0, 2)
        if body.get("error"):
            err_msg = str(body["error"])
            repo.write_audit_log(
                principal.tenant_id,
                principal.actor_uid or principal.api_key_id or "api_key",
                "mcp.tool.failed",
                "mcp_server",
                server_id,
                {"toolName": req.tool_name, "agentId": req.agent_id, "error": err_msg[:200]},
            )
            return McpToolInvokeResponse(
                serverId=server_id,
                serverName=server.name,
                toolName=req.tool_name,
                status="failed",
                latencyMs=latency_ms,
                error=err_msg,
            )

        repo.record_mcp_invocation(principal.tenant_id, server_id, increment_invocations=True)
        repo.write_audit_log(
            principal.tenant_id,
            principal.actor_uid or principal.api_key_id or "api_key",
            "mcp.tool.invoked",
            "mcp_server",
            server_id,
            {"toolName": req.tool_name, "agentId": req.agent_id, "latencyMs": latency_ms},
        )
        return McpToolInvokeResponse(
            serverId=server_id,
            serverName=server.name,
            toolName=req.tool_name,
            status="succeeded",
            latencyMs=latency_ms,
            result=body.get("result", body),
        )
    except HTTPException:
        raise
    except Exception as exc:
        latency_ms = round((time.perf_counter() - started) * 1000.0, 2)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"MCP tool invocation failed after {latency_ms} ms: {exc}",
        ) from exc
