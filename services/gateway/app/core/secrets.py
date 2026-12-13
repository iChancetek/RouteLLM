"""Secure provider credential storage abstraction (Google Secret Manager + encrypted local dev vault).

NON-NEGOTIABLE: Plaintext provider API keys are NEVER persisted in Cloud Firestore.
"""

from __future__ import annotations

import base64
import hashlib
import os
import re
from abc import ABC, abstractmethod
from typing import Dict, Optional

from cryptography.fernet import Fernet


def mask_secret(secret_value: str) -> str:
    """Return a safe display mask exposing at most the last 4 characters."""
    cleaned = secret_value.strip()
    if len(cleaned) <= 4:
        return "••••"
    return f"••••{cleaned[-4:]}"


def _sanitize_secret_id(raw: str) -> str:
    return re.sub(r"[^a-zA-Z0-9_-]", "-", raw)[:180]


class SecretStore(ABC):
    """Provider-neutral credential vault interface."""

    @abstractmethod
    def store_secret(self, tenant_id: str, connection_id: str, secret_value: str) -> str:
        """Persist secret securely and return an opaque secretRef URI."""

    @abstractmethod
    def rotate_secret(self, secret_ref: str, new_secret_value: str) -> str:
        """Add a new version to an existing secret and return the updated secretRef."""

    @abstractmethod
    def resolve_secret(self, secret_ref: str) -> str:
        """Resolve secretRef to the plaintext credential strictly inside backend memory."""

    @abstractmethod
    def delete_secret(self, secret_ref: str) -> None:
        """Destroy or remove secret versions when a provider connection is deleted."""


class LocalEncryptedSecretStore(SecretStore):
    """In-memory AES/Fernet-encrypted vault for local development and automated testing.

    Supports explicit `env://VAR_NAME` references for local operator smoke testing without
    ever persisting plaintext secrets in Firestore.
    """

    def __init__(self, master_key_material: str) -> None:
        digest = hashlib.sha256(master_key_material.encode("utf-8")).digest()
        self._fernet = Fernet(base64.urlsafe_b64encode(digest))
        self._ciphertext_store: Dict[str, bytes] = {}
        self._versions: Dict[str, int] = {}

    def store_secret(self, tenant_id: str, connection_id: str, secret_value: str) -> str:
        base_id = _sanitize_secret_id(f"rllm-t-{tenant_id}-p-{connection_id}")
        version = self._versions.get(base_id, 0) + 1
        self._versions[base_id] = version
        ref = f"local-vault://{base_id}/versions/{version}"
        self._ciphertext_store[ref] = self._fernet.encrypt(secret_value.encode("utf-8"))
        return ref

    def rotate_secret(self, secret_ref: str, new_secret_value: str) -> str:
        if not secret_ref.startswith("local-vault://"):
            raise ValueError("Unsupported secret reference scheme for LocalEncryptedSecretStore.")
        base_id = secret_ref.removeprefix("local-vault://").split("/versions/")[0]
        version = self._versions.get(base_id, 0) + 1
        self._versions[base_id] = version
        new_ref = f"local-vault://{base_id}/versions/{version}"
        self._ciphertext_store[new_ref] = self._fernet.encrypt(new_secret_value.encode("utf-8"))
        return new_ref

    def resolve_secret(self, secret_ref: str) -> str:
        if secret_ref.startswith("env://"):
            var_name = secret_ref.removeprefix("env://").strip()
            val = os.getenv(var_name)
            if not val:
                raise KeyError(f"Environment secret '{var_name}' is not set.")
            return val
        token = self._ciphertext_store.get(secret_ref)
        if token is None:
            raise KeyError("Secret reference not found in vault.")
        return self._fernet.decrypt(token).decode("utf-8")

    def delete_secret(self, secret_ref: str) -> None:
        self._ciphertext_store.pop(secret_ref, None)


class GoogleSecretManagerStore(SecretStore):
    """Production Google Cloud Secret Manager backend for tenant BYOK & platform credentials."""

    def __init__(self, project_id: str) -> None:
        from google.cloud import secretmanager  # lazy import so offline unit tests need no ADC

        self._project_id = project_id
        self._client = secretmanager.SecretManagerServiceClient()

    def store_secret(self, tenant_id: str, connection_id: str, secret_value: str) -> str:
        secret_id = _sanitize_secret_id(f"rllm-t-{tenant_id}-p-{connection_id}")
        parent = f"projects/{self._project_id}"
        secret_name = f"{parent}/secrets/{secret_id}"
        try:
            self._client.get_secret(request={"name": secret_name})
        except Exception:
            self._client.create_secret(
                request={
                    "parent": parent,
                    "secret_id": secret_id,
                    "secret": {
                        "replication": {"automatic": {}},
                        "labels": {"managed-by": "routellm"},
                    },
                }
            )
        version = self._client.add_secret_version(
            request={
                "parent": secret_name,
                "payload": {"data": secret_value.encode("utf-8")},
            }
        )
        return f"gcp-sm://{version.name}"

    def rotate_secret(self, secret_ref: str, new_secret_value: str) -> str:
        resource_name = secret_ref.removeprefix("gcp-sm://")
        secret_parent = resource_name.split("/versions/")[0]
        version = self._client.add_secret_version(
            request={
                "parent": secret_parent,
                "payload": {"data": new_secret_value.encode("utf-8")},
            }
        )
        return f"gcp-sm://{version.name}"

    def resolve_secret(self, secret_ref: str) -> str:
        if secret_ref.startswith("env://"):
            var_name = secret_ref.removeprefix("env://").strip()
            val = os.getenv(var_name)
            if not val:
                raise KeyError(f"Environment secret '{var_name}' is not set.")
            return val
        resource_name = secret_ref.removeprefix("gcp-sm://")
        response = self._client.access_secret_version(request={"name": resource_name})
        return response.payload.data.decode("utf-8")

    def delete_secret(self, secret_ref: str) -> None:
        if not secret_ref.startswith("gcp-sm://"):
            return
        resource_name = secret_ref.removeprefix("gcp-sm://")
        secret_parent = resource_name.split("/versions/")[0]
        try:
            self._client.delete_secret(request={"name": secret_parent})
        except Exception:
            pass

