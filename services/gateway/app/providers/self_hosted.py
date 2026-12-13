"""Phase 14: Self-Hosted Inference Engine specializations (vLLM, SGLang, NVIDIA TensorRT-LLM)."""

from __future__ import annotations

from typing import Any, Dict, Optional

from app.domain.providers import (
    CanonicalRequest,
    ServingProvider,
)


def build_self_hosted_engine_extensions(
    serving_provider: ServingProvider,
    request: CanonicalRequest,
    *,
    quantization_hint: Optional[str] = None,
) -> Dict[str, Any]:
    """Attach documented engine-specific extensions without modifying the core routing engine."""
    ext: Dict[str, Any] = {}
    if (
        serving_provider == ServingProvider.SELF_HOSTED_VLLM
        and request.response_format
        and request.response_format.type == "json_schema"
        and request.response_format.json_schema
    ):
        ext["guided_json"] = request.response_format.json_schema
    elif (
        serving_provider == ServingProvider.SELF_HOSTED_SGLANG
        and request.response_format
        and request.response_format.type == "json_schema"
        and request.response_format.json_schema
    ):
        ext["sglang_structured_output"] = True
    elif serving_provider == ServingProvider.SELF_HOSTED_TENSORRT and quantization_hint:
        ext["tensorrt_quantization"] = quantization_hint
    return ext

