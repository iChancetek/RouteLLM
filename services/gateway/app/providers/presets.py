"""Verified official provider presets and model-family inference utilities."""

from __future__ import annotations

from typing import Dict, List

from app.domain.providers import (
    ModelFamily,
    ProviderPresetDescriptor,
    ProviderProtocol,
    ServingProvider,
)

PROVIDER_PRESETS: Dict[ServingProvider, ProviderPresetDescriptor] = {
    ServingProvider.OPENAI: ProviderPresetDescriptor(
        servingProvider=ServingProvider.OPENAI,
        displayName="OpenAI",
        protocol=ProviderProtocol.OPENAI_COMPATIBLE,
        defaultBaseUrl="https://api.openai.com/v1",
        regionalEndpoints={"global": "https://api.openai.com/v1"},
        typicalModelFamilies=[ModelFamily.OPENAI],
        discoveryPath="/models",
        requiresApiKey=True,
        isSelfHosted=False,
        docsUrl="https://platform.openai.com/docs/api-reference",
    ),
    ServingProvider.ANTHROPIC: ProviderPresetDescriptor(
        servingProvider=ServingProvider.ANTHROPIC,
        displayName="Anthropic (Claude)",
        protocol=ProviderProtocol.ANTHROPIC_MESSAGES,
        defaultBaseUrl="https://api.anthropic.com/v1",
        regionalEndpoints={"global": "https://api.anthropic.com/v1"},
        typicalModelFamilies=[ModelFamily.CLAUDE],
        discoveryPath="/models",
        requiresApiKey=True,
        isSelfHosted=False,
        docsUrl="https://docs.anthropic.com/",
    ),
    ServingProvider.GEMINI: ProviderPresetDescriptor(
        servingProvider=ServingProvider.GEMINI,
        displayName="Google Gemini",
        protocol=ProviderProtocol.GEMINI_NATIVE,
        defaultBaseUrl="https://generativelanguage.googleapis.com/v1beta",
        regionalEndpoints={"global": "https://generativelanguage.googleapis.com/v1beta"},
        typicalModelFamilies=[ModelFamily.GEMINI],
        discoveryPath="/models",
        requiresApiKey=True,
        isSelfHosted=False,
        docsUrl="https://ai.google.dev/api",
    ),
    ServingProvider.DEEPSEEK: ProviderPresetDescriptor(
        servingProvider=ServingProvider.DEEPSEEK,
        displayName="DeepSeek",
        protocol=ProviderProtocol.OPENAI_COMPATIBLE,
        defaultBaseUrl="https://api.deepseek.com/v1",
        regionalEndpoints={"global": "https://api.deepseek.com/v1"},
        typicalModelFamilies=[ModelFamily.DEEPSEEK],
        discoveryPath="/models",
        requiresApiKey=True,
        isSelfHosted=False,
        docsUrl="https://api-docs.deepseek.com/",
    ),
    ServingProvider.XAI: ProviderPresetDescriptor(
        servingProvider=ServingProvider.XAI,
        displayName="xAI (Grok)",
        protocol=ProviderProtocol.OPENAI_COMPATIBLE,
        defaultBaseUrl="https://api.x.ai/v1",
        regionalEndpoints={"global": "https://api.x.ai/v1"},
        typicalModelFamilies=[ModelFamily.GROK],
        discoveryPath="/models",
        requiresApiKey=True,
        isSelfHosted=False,
        docsUrl="https://docs.x.ai/docs",
    ),
    ServingProvider.MOONSHOT: ProviderPresetDescriptor(
        servingProvider=ServingProvider.MOONSHOT,
        displayName="Moonshot AI (Kimi)",
        protocol=ProviderProtocol.OPENAI_COMPATIBLE,
        defaultBaseUrl="https://api.moonshot.ai/v1",
        regionalEndpoints={
            "global": "https://api.moonshot.ai/v1",
            "cn": "https://api.moonshot.cn/v1",
        },
        typicalModelFamilies=[ModelFamily.KIMI],
        discoveryPath="/models",
        requiresApiKey=True,
        isSelfHosted=False,
        docsUrl="https://platform.moonshot.ai/",
    ),
    ServingProvider.ZHIPU: ProviderPresetDescriptor(
        servingProvider=ServingProvider.ZHIPU,
        displayName="Z.ai / Zhipu AI (GLM)",
        protocol=ProviderProtocol.OPENAI_COMPATIBLE,
        defaultBaseUrl="https://api.z.ai/api/paas/v4",
        regionalEndpoints={
            "international": "https://api.z.ai/api/paas/v4",
            "cn": "https://open.bigmodel.cn/api/paas/v4",
        },
        typicalModelFamilies=[ModelFamily.GLM],
        discoveryPath="/models",
        requiresApiKey=True,
        isSelfHosted=False,
        docsUrl="https://z.ai/model-api",
    ),
    ServingProvider.GROQ: ProviderPresetDescriptor(
        servingProvider=ServingProvider.GROQ,
        displayName="Groq Inference (Llama & Open-Weight)",
        protocol=ProviderProtocol.OPENAI_COMPATIBLE,
        defaultBaseUrl="https://api.groq.com/openai/v1",
        regionalEndpoints={"global": "https://api.groq.com/openai/v1"},
        typicalModelFamilies=[ModelFamily.LLAMA, ModelFamily.DEEPSEEK, ModelFamily.KIMI],
        discoveryPath="/models",
        requiresApiKey=True,
        isSelfHosted=False,
        docsUrl="https://console.groq.com/docs/openai",
    ),
    ServingProvider.TOGETHER: ProviderPresetDescriptor(
        servingProvider=ServingProvider.TOGETHER,
        displayName="Together AI (Llama, DeepSeek, Kimi, GLM)",
        protocol=ProviderProtocol.OPENAI_COMPATIBLE,
        defaultBaseUrl="https://api.together.ai/v1",
        regionalEndpoints={
            "global": "https://api.together.ai/v1",
            "us": "https://us-api.together.ai/v1",
        },
        typicalModelFamilies=[
            ModelFamily.LLAMA,
            ModelFamily.DEEPSEEK,
            ModelFamily.KIMI,
            ModelFamily.GLM,
        ],
        discoveryPath="/models",
        requiresApiKey=True,
        isSelfHosted=False,
        docsUrl="https://docs.together.ai/docs/openai-compatibility",
    ),
    ServingProvider.FIREWORKS: ProviderPresetDescriptor(
        servingProvider=ServingProvider.FIREWORKS,
        displayName="Fireworks AI (Llama, DeepSeek, Kimi, GLM)",
        protocol=ProviderProtocol.OPENAI_COMPATIBLE,
        defaultBaseUrl="https://api.fireworks.ai/inference/v1",
        regionalEndpoints={"global": "https://api.fireworks.ai/inference/v1"},
        typicalModelFamilies=[
            ModelFamily.LLAMA,
            ModelFamily.DEEPSEEK,
            ModelFamily.KIMI,
            ModelFamily.GLM,
        ],
        discoveryPath="/models",
        requiresApiKey=True,
        isSelfHosted=False,
        docsUrl="https://docs.fireworks.ai/api-reference/openai-compatibility",
    ),
    ServingProvider.DEEPINFRA: ProviderPresetDescriptor(
        servingProvider=ServingProvider.DEEPINFRA,
        displayName="DeepInfra (Llama, DeepSeek, Kimi, GLM)",
        protocol=ProviderProtocol.OPENAI_COMPATIBLE,
        defaultBaseUrl="https://api.deepinfra.com/v1/openai",
        regionalEndpoints={"global": "https://api.deepinfra.com/v1/openai"},
        typicalModelFamilies=[
            ModelFamily.LLAMA,
            ModelFamily.DEEPSEEK,
            ModelFamily.KIMI,
            ModelFamily.GLM,
        ],
        discoveryPath="/models",
        requiresApiKey=True,
        isSelfHosted=False,
        docsUrl="https://deepinfra.com/docs/api-reference",
    ),
    ServingProvider.META_LLAMA: ProviderPresetDescriptor(
        servingProvider=ServingProvider.META_LLAMA,
        displayName="Meta Llama API",
        protocol=ProviderProtocol.OPENAI_COMPATIBLE,
        defaultBaseUrl="https://api.llama.com/compat/v1",
        regionalEndpoints={"global": "https://api.llama.com/compat/v1"},
        typicalModelFamilies=[ModelFamily.LLAMA],
        discoveryPath="/models",
        requiresApiKey=True,
        isSelfHosted=False,
        docsUrl="https://llama.developer.meta.com/",
    ),
    ServingProvider.SELF_HOSTED_VLLM: ProviderPresetDescriptor(
        servingProvider=ServingProvider.SELF_HOSTED_VLLM,
        displayName="Self-Hosted vLLM",
        protocol=ProviderProtocol.OPENAI_COMPATIBLE,
        defaultBaseUrl=None,
        regionalEndpoints={},
        typicalModelFamilies=[
            ModelFamily.LLAMA,
            ModelFamily.DEEPSEEK,
            ModelFamily.KIMI,
            ModelFamily.GLM,
            ModelFamily.OTHER,
        ],
        discoveryPath="/models",
        requiresApiKey=False,
        isSelfHosted=True,
        docsUrl="https://docs.vllm.ai/",
    ),
    ServingProvider.SELF_HOSTED_SGLANG: ProviderPresetDescriptor(
        servingProvider=ServingProvider.SELF_HOSTED_SGLANG,
        displayName="Self-Hosted SGLang",
        protocol=ProviderProtocol.OPENAI_COMPATIBLE,
        defaultBaseUrl=None,
        regionalEndpoints={},
        typicalModelFamilies=[
            ModelFamily.LLAMA,
            ModelFamily.DEEPSEEK,
            ModelFamily.KIMI,
            ModelFamily.GLM,
            ModelFamily.OTHER,
        ],
        discoveryPath="/models",
        requiresApiKey=False,
        isSelfHosted=True,
        docsUrl="https://docs.sglang.ai/",
    ),
    ServingProvider.SELF_HOSTED_TENSORRT: ProviderPresetDescriptor(
        servingProvider=ServingProvider.SELF_HOSTED_TENSORRT,
        displayName="Self-Hosted NVIDIA TensorRT-LLM",
        protocol=ProviderProtocol.OPENAI_COMPATIBLE,
        defaultBaseUrl=None,
        regionalEndpoints={},
        typicalModelFamilies=[ModelFamily.LLAMA, ModelFamily.DEEPSEEK, ModelFamily.OTHER],
        discoveryPath="/models",
        requiresApiKey=False,
        isSelfHosted=True,
        docsUrl="https://nvidia.github.io/TensorRT-LLM/",
    ),
    ServingProvider.OPENAI_COMPATIBLE: ProviderPresetDescriptor(
        servingProvider=ServingProvider.OPENAI_COMPATIBLE,
        displayName="Custom OpenAI-Compatible Endpoint",
        protocol=ProviderProtocol.OPENAI_COMPATIBLE,
        defaultBaseUrl=None,
        regionalEndpoints={},
        typicalModelFamilies=[ModelFamily.OTHER],
        discoveryPath="/models",
        requiresApiKey=False,
        isSelfHosted=True,
        docsUrl=None,
    ),
}


def list_provider_presets() -> List[ProviderPresetDescriptor]:
    return list(PROVIDER_PRESETS.values())


def get_provider_preset(provider: ServingProvider) -> ProviderPresetDescriptor:
    return PROVIDER_PRESETS[provider]


def infer_model_family(
    model_id: str, serving_provider: ServingProvider | None = None
) -> ModelFamily:
    """Decouple model_family from serving_provider using model identifier patterns first."""
    lower = model_id.lower()

    if "claude" in lower:
        return ModelFamily.CLAUDE
    if "gemini" in lower or "gemma" in lower:
        return ModelFamily.GEMINI
    if "deepseek" in lower:
        return ModelFamily.DEEPSEEK
    if "kimi" in lower or "moonshot" in lower:
        return ModelFamily.KIMI
    if "glm" in lower or "chatglm" in lower or "codegeex" in lower:
        return ModelFamily.GLM
    if "grok" in lower:
        return ModelFamily.GROK
    if "llama" in lower:
        return ModelFamily.LLAMA
    if any(
        lower.startswith(prefix)
        for prefix in (
            "gpt-",
            "o1",
            "o3",
            "o4",
            "chatgpt-",
            "text-embedding-",
            "whisper-",
            "tts-",
            "dall-e-",
        )
    ):
        return ModelFamily.OPENAI

    # Fallback only when serving provider is a single-family first-party host
    first_party_defaults = {
        ServingProvider.OPENAI: ModelFamily.OPENAI,
        ServingProvider.ANTHROPIC: ModelFamily.CLAUDE,
        ServingProvider.GEMINI: ModelFamily.GEMINI,
        ServingProvider.DEEPSEEK: ModelFamily.DEEPSEEK,
        ServingProvider.XAI: ModelFamily.GROK,
        ServingProvider.MOONSHOT: ModelFamily.KIMI,
        ServingProvider.ZHIPU: ModelFamily.GLM,
        ServingProvider.META_LLAMA: ModelFamily.LLAMA,
    }
    if serving_provider in first_party_defaults:
        return first_party_defaults[serving_provider]
    return ModelFamily.OTHER

