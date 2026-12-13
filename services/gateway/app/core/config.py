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
        default="http://localhost:3000,http://127.0.0.1:3000",
        alias="ROUTELLM_CORS_ORIGINS",
    )

    @property
    def cors_origins(self) -> List[str]:
        return [o.strip() for o in self.cors_origins_raw.split(",") if o.strip()]

    @property
    def has_service_account_env(self) -> bool:
        return bool(
            self.firebase_project_id
            and self.firebase_client_email
            and self.firebase_private_key
        )


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()

