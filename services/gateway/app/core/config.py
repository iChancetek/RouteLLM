"""Core environment and application configuration for RouteLLM Gateway."""

from functools import lru_cache
from pathlib import Path
from typing import List

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


def _find_env_file() -> str | None:
    """Locate .env.local at the RouteLLM repository root for local development."""
    current = Path(__file__).resolve()
    for parent in current.parents:
        candidate = parent / ".env.local"
        if candidate.is_file():
            return str(candidate)
    return None


class Settings(BaseSettings):
    """Runtime settings sourced exclusively from environment or local .env.local."""

    model_config = SettingsConfigDict(
        env_file=_find_env_file(),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    service_name: str = "routellm-gateway"
    service_version: str = "1.0.0"
    environment: str = Field(default="development", alias="ROUTELLM_ENV")

    # Firebase / GCP Configuration
    firebase_project_id: str | None = Field(default=None, alias="FIREBASE_PROJECT_ID")
    firebase_client_email: str | None = Field(default=None, alias="FIREBASE_CLIENT_EMAIL")
    firebase_private_key: str | None = Field(default=None, alias="FIREBASE_PRIVATE_KEY")
    firebase_storage_bucket: str | None = Field(
        default=None, alias="NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET"
    )

    # Security & Key Hashing
    api_key_pepper: str = Field(
        default="routellm-dev-pepper-replace-via-secret-manager",
        alias="ROUTELLM_API_KEY_PEPPER",
    )
    use_gcp_secret_manager: bool = Field(
        default=False, alias="ROUTELLM_USE_GCP_SECRET_MANAGER"
    )
    # Phase 4 Edge & Traffic Protection
    default_tenant_rpm: int = Field(default=120, alias="ROUTELLM_DEFAULT_TENANT_RPM")
    max_concurrent_per_tenant: int = Field(
        default=25, alias="ROUTELLM_MAX_CONCURRENT_PER_TENANT"
    )
    max_concurrent_global: int = Field(default=250, alias="ROUTELLM_MAX_CONCURRENT_GLOBAL")
    max_request_body_bytes: int = Field(
        default=10 * 1024 * 1024, alias="ROUTELLM_MAX_REQUEST_BODY_BYTES"
    )
    edge_shared_secret: str | None = Field(default=None, alias="ROUTELLM_EDGE_SHARED_SECRET")
    cors_origins_raw: str = Field(
        default=(
            "https://routellm.us,https://www.routellm.us,"
            "https://api.routellm.us,https://gateway.routellm.us,"
            "https://ichancetek.com,https://www.ichancetek.com,"
            "https://routellm--routellm221.us-east4.hosted.app,"
            "https://routellm221.web.app,https://routellm221.firebaseapp.com,"
            "http://localhost:3000,http://127.0.0.1:3000"
        ),
        alias="ROUTELLM_CORS_ORIGINS",
    )
    # Active Semantic Caching (enabled automatically outside test environment)
    semantic_cache_enabled: bool = Field(
        default=True, alias="ROUTELLM_SEMANTIC_CACHE_ENABLED"
    )
    semantic_cache_ttl_seconds: int = Field(
        default=3600, alias="ROUTELLM_SEMANTIC_CACHE_TTL_SECONDS"
    )
    semantic_cache_min_similarity: float = Field(
        default=0.94, alias="ROUTELLM_SEMANTIC_CACHE_MIN_SIMILARITY"
    )
    # Optional Stripe Prepaid Credit Wallet (configure via GCP Secret Manager)
    stripe_secret_key: str | None = Field(default=None, alias="STRIPE_SECRET_KEY")
    stripe_webhook_secret: str | None = Field(default=None, alias="STRIPE_WEBHOOK_SECRET")
    # WYRES Live Telemetry Configuration (by ChanceTEK) — always sourced from env/Secret Manager
    wyres_tracing: bool = Field(default=False, alias="WYRES_TRACING")
    wyres_api_key: str | None = Field(default=None, alias="WYRES_API_KEY")
    wyres_project: str | None = Field(default=None, alias="WYRES_PROJECT")
    wyres_environment: str | None = Field(default=None, alias="WYRES_ENVIRONMENT")
    wyres_endpoint: str | None = Field(default=None, alias="WYRES_ENDPOINT")
    # Backward-compatibility ChanceTEK IQ aliases
    chancetek_iq_api_key: str | None = Field(default=None, alias="CHANCETEK_IQ_API_KEY")
    chancetek_iq_project: str | None = Field(default=None, alias="CHANCETEK_IQ_PROJECT")
    chancetek_iq_endpoint: str | None = Field(default=None, alias="CHANCETEK_IQ_ENDPOINT")
    cors_origin_regex: str | None = Field(
        default=(
            r"^https://([a-z0-9-]+\.)?routellm\.us$"
            r"|^https://([a-z0-9-]+\.)?ichancetek\.com$"
            r"|^https://[a-z0-9-]+--routellm221\.[a-z0-9-]+\.hosted\.app$"
        ),
        alias="ROUTELLM_CORS_ORIGIN_REGEX",
    )
    platform_admin_emails_raw: str = Field(
        default="chancellor@ichancetek.com",
        alias="ROUTELLM_PLATFORM_ADMIN_EMAILS",
    )

    @property
    def cors_origins(self) -> List[str]:
        return [o.strip() for o in self.cors_origins_raw.split(",") if o.strip()]

    @property
    def platform_admin_emails(self) -> set[str]:
        return {e.strip().lower() for e in self.platform_admin_emails_raw.split(",") if e.strip()}

    @property
    def has_service_account_env(self) -> bool:
        return bool(
            self.firebase_project_id
            and self.firebase_client_email
            and self.firebase_private_key
        )

    @property
    def resolved_wyres_api_key(self) -> str | None:
        val = (self.wyres_api_key or self.chancetek_iq_api_key or "").strip()
        return val or None

    @property
    def resolved_wyres_project(self) -> str:
        val = (self.wyres_project or self.chancetek_iq_project or "routellm-us").strip()
        return val or "routellm-us"

    @property
    def resolved_wyres_environment(self) -> str:
        val = (self.wyres_environment or self.environment or "production").strip()
        return val or "production"

    @property
    def resolved_wyres_endpoint(self) -> str | None:
        val = (self.wyres_endpoint or self.chancetek_iq_endpoint or "").strip()
        return val or None

    @property
    def wyres_live_enabled(self) -> bool:
        return bool(
            self.wyres_tracing
            and self.resolved_wyres_api_key
            and self.resolved_wyres_endpoint
            and self.environment != "test"
        )


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()

