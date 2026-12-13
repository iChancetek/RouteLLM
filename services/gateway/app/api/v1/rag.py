"""Phase 10 Context Intelligence, Provider-Independent Embeddings & Firestore Vector Search RAG APIs."""

from __future__ import annotations

import uuid
from typing import List

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status

from app.auth.dependencies import (
    get_adapter_factory,
    get_repository,
    get_secret_store,
    require_permission,
)
from app.core.secrets import SecretStore
from app.domain.models import Permission, TenantContext
from app.domain.platform import (
    DocumentIngestRequest,
    DocumentIngestResponse,
    KnowledgeChunkRecord,
    KnowledgeCollectionCreateRequest,
    KnowledgeCollectionRecord,
    VectorSearchRequest,
    VectorSearchResponse,
)
from app.providers.registry import ProviderAdapterFactory
from app.rag.embeddings import resolve_embedding_provider
from app.rag.processor import chunk_text, optimize_context_hits, parse_document_text
from app.repositories.base import RouteLLMRepository

router = APIRouter(prefix="/knowledge", tags=["Context Intelligence & Vector Search"])


@router.get("/collections", response_model=List[KnowledgeCollectionRecord])
def list_collections(
    limit: int = Query(default=50, ge=1, le=100),
    ctx: TenantContext = Depends(require_permission(Permission.FILES_READ)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> List[KnowledgeCollectionRecord]:
    return repo.list_knowledge_collections(ctx.tenant_id, limit=limit)


@router.post(
    "/collections",
    response_model=KnowledgeCollectionRecord,
    status_code=status.HTTP_201_CREATED,
)
def create_collection(
    req: KnowledgeCollectionCreateRequest,
    ctx: TenantContext = Depends(require_permission(Permission.FILES_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> KnowledgeCollectionRecord:
    return repo.create_knowledge_collection(ctx.tenant_id, ctx.user.uid, req)


@router.delete("/collections/{collection_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_collection(
    collection_id: str,
    ctx: TenantContext = Depends(require_permission(Permission.FILES_DELETE)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> Response:
    if not repo.delete_knowledge_collection(ctx.tenant_id, ctx.user.uid, collection_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Collection not found.")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/collections/{collection_id}/ingest",
    response_model=DocumentIngestResponse,
    status_code=status.HTTP_201_CREATED,
)
async def ingest_document(
    collection_id: str,
    req: DocumentIngestRequest,
    ctx: TenantContext = Depends(require_permission(Permission.FILES_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
    secret_store: SecretStore = Depends(get_secret_store),
    adapter_factory: ProviderAdapterFactory = Depends(get_adapter_factory),
) -> DocumentIngestResponse:
    """Parse, chunk, embed via provider-independent interface (OpenAI default), and store Firestore Vectors."""
    col = repo.get_knowledge_collection(ctx.tenant_id, collection_id)
    if col is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Collection not found.")

    if req.storage_path and not req.storage_path.startswith(f"tenants/{ctx.tenant_id}/"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="storagePath must reside within the authenticated tenant's Firebase Storage namespace.",
        )

    normalized = parse_document_text(req.content_text, req.content_type)
    pieces = chunk_text(
        normalized,
        chunk_size_chars=req.chunk_size_chars,
        chunk_overlap_chars=req.chunk_overlap_chars,
    )
    if not pieces:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Document produced zero indexable text chunks.",
        )

    connections = repo.list_provider_connections(ctx.tenant_id, limit=50)
    emb_service = resolve_embedding_provider(
        connections=connections,
        preferred_provider=col.embedding_provider,
        secret_store=secret_store,
        adapter_factory=adapter_factory,
    )
    batch = await emb_service.embed_texts(
        pieces, model=col.embedding_model, dimensions=col.embedding_dimensions
    )

    document_id = f"doc_{uuid.uuid4().hex[:14]}"
    chunk_records: List[KnowledgeChunkRecord] = []
    for idx, (piece_text, vec) in enumerate(zip(pieces, batch.vectors)):
        chunk_records.append(
            KnowledgeChunkRecord(
                chunkId=f"chk_{document_id}_{idx}",
                tenantId=ctx.tenant_id,
                collectionId=collection_id,
                documentId=document_id,
                documentTitle=req.title.strip(),
                fileName=req.file_name,
                storagePath=req.storage_path,
                chunkIndex=idx,
                text=piece_text,
                tokenEstimate=max(1, len(piece_text) // 4),
                embedding=vec,
                embeddingModel=batch.model,
                metadata=req.metadata,
            )
        )

    created = repo.store_knowledge_chunks(
        ctx.tenant_id,
        collection_id,
        document_id,
        {
            "title": req.title.strip(),
            "fileName": req.file_name,
            "contentType": req.content_type,
            "storagePath": req.storage_path,
            "ownerUid": ctx.user.uid,
        },
        chunk_records,
    )
    return DocumentIngestResponse(
        documentId=document_id,
        collectionId=collection_id,
        chunksCreated=created,
        embeddingProvider=batch.provider,
        embeddingModel=batch.model,
        embeddingDimensions=batch.dimensions,
    )


@router.post("/collections/{collection_id}/search", response_model=VectorSearchResponse)
async def vector_search_collection(
    collection_id: str,
    req: VectorSearchRequest,
    ctx: TenantContext = Depends(require_permission(Permission.FILES_READ)),
    repo: RouteLLMRepository = Depends(get_repository),
    secret_store: SecretStore = Depends(get_secret_store),
    adapter_factory: ProviderAdapterFactory = Depends(get_adapter_factory),
) -> VectorSearchResponse:
    """Tenant-isolated Firestore Vector Search with deduplication, context budgeting, and citations."""
    col = repo.get_knowledge_collection(ctx.tenant_id, collection_id)
    if col is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Collection not found.")

    connections = repo.list_provider_connections(ctx.tenant_id, limit=50)
    emb_service = resolve_embedding_provider(
        connections=connections,
        preferred_provider=col.embedding_provider,
        secret_store=secret_store,
        adapter_factory=adapter_factory,
    )
    batch = await emb_service.embed_texts(
        [req.query], model=col.embedding_model, dimensions=col.embedding_dimensions
    )
    raw_hits = repo.vector_search_chunks(
        ctx.tenant_id, collection_id, batch.vectors[0], top_k=req.top_k
    )
    hits, assembled, total_tokens = optimize_context_hits(
        raw_hits,
        max_context_tokens=req.max_context_tokens,
        deduplicate=req.deduplicate,
    )
    return VectorSearchResponse(
        collectionId=collection_id,
        query=req.query,
        hits=hits,
        assembledContext=assembled,
        totalContextTokens=total_tokens,
    )

