"""Static contract checks for Firebase Security Rules, Storage Rules, Indexes, and Hygiene."""

from __future__ import annotations

import json
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[3]


def test_firestore_rules_enforce_strict_tenant_boundaries():
    rules = (REPO_ROOT / "firebase" / "firestore.rules").read_text(encoding="utf-8")
    assert "rules_version = '2';" in rules
    assert "match /apiKeyLookup/{keyHash}" in rules
    assert "allow read, write: if false;" in rules
    assert "function isActiveMember(tenantId)" in rules
    assert "match /tenants/{tenantId}" in rules
    assert "match /auditLogs/{eventId}" in rules
    assert "match /billingLedger/{entryId}" in rules


def test_storage_rules_enforce_tenant_prefix_and_size_limits():
    rules = (REPO_ROOT / "firebase" / "storage.rules").read_text(encoding="utf-8")
    assert "match /tenants/{tenantId}/{category}/{fileId}/{fileName}" in rules
    assert "isActiveTenantMember(tenantId)" in rules
    assert "50 * 1024 * 1024" in rules
    assert "allow read, write: if false;" in rules


def test_firestore_indexes_valid_json_and_include_vector_and_ttl():
    raw = json.loads((REPO_ROOT / "firebase" / "firestore.indexes.json").read_text(encoding="utf-8"))
    assert "indexes" in raw and len(raw["indexes"]) >= 8
    vector_indexes = [
        idx
        for idx in raw["indexes"]
        if any("vectorConfig" in f for f in idx.get("fields", []))
    ]
    assert len(vector_indexes) >= 2
    vector_collections = {idx["collectionGroup"] for idx in vector_indexes}
    assert "chunks" in vector_collections
    assert "platform_copilot_knowledge" in vector_collections
    ttl_fields = [fo["fieldPath"] for fo in raw.get("fieldOverrides", []) if fo.get("ttl")]
    assert "expiresAt" in ttl_fields


def test_gitignore_protects_secrets():
    gitignore = (REPO_ROOT / ".gitignore").read_text(encoding="utf-8")
    assert ".env.local" in gitignore
    assert "*firebase-adminsdk*.json" in gitignore

