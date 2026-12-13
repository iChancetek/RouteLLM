"""Firebase Admin SDK initialization and Firebase Auth ID token verification."""

from __future__ import annotations

import logging
import os
from typing import Any, Dict

import firebase_admin
from firebase_admin import auth as firebase_auth
from firebase_admin import credentials, firestore

from app.core.config import Settings, get_settings

logger = logging.getLogger(__name__)


def init_firebase_app(settings: Settings | None = None) -> firebase_admin.App:
    """Initialize Firebase Admin SDK idempotently using env credentials or Cloud Run ADC."""
    cfg = settings or get_settings()

    try:
        return firebase_admin.get_app()
    except ValueError:
        pass

    options: Dict[str, Any] = {}
    if cfg.firebase_project_id:
        options["projectId"] = cfg.firebase_project_id
    if cfg.firebase_storage_bucket:
        options["storageBucket"] = cfg.firebase_storage_bucket

    # Emulator mode avoids requiring production credentials during local testing.
    if os.getenv("FIRESTORE_EMULATOR_HOST") or os.getenv("FIREBASE_AUTH_EMULATOR_HOST"):
        logger.info("Initializing Firebase Admin SDK in Emulator mode.")
        return firebase_admin.initialize_app(options=options)

    if cfg.has_service_account_env:
        private_key = (cfg.firebase_private_key or "").replace("\\n", "\n")
        cred_info = {
            "type": "service_account",
            "project_id": cfg.firebase_project_id,
            "private_key": private_key,
            "client_email": cfg.firebase_client_email,
            "token_uri": "https://oauth2.googleapis.com/token",
        }
        cred = credentials.Certificate(cred_info)
        logger.info(
            "Initializing Firebase Admin SDK with service account for project %s.",
            cfg.firebase_project_id,
        )
        return firebase_admin.initialize_app(cred, options=options)

    logger.info("Initializing Firebase Admin SDK with Application Default Credentials.")
    return firebase_admin.initialize_app(options=options)


def get_firestore_client(settings: Settings | None = None):
    """Return the exclusive Firestore client instance."""
    app = init_firebase_app(settings)
    return firestore.client(app=app)


def verify_firebase_id_token(id_token: str, check_revoked: bool = True) -> Dict[str, Any]:
    """Verify a Firebase ID token via Firebase Admin SDK and return decoded claims."""
    app = init_firebase_app()
    return firebase_auth.verify_id_token(id_token, app=app, check_revoked=check_revoked)

