# RouteLLM — Deployment, Environment & Secret Management Runbook

## Secret Management Rules (Non-Negotiable)
1. **Never** commit `.env`, `.env.local`, private keys, or Firebase service account JSON files to GitHub.
2. **Never** store plaintext provider API keys or RouteLLM API secrets in Cloud Firestore.
3. Production secrets are managed exclusively in **Google Secret Manager** under project `routellm221`:
   - `ROUTELLM_API_KEY_PEPPER` (HMAC-SHA256 pepper for RouteLLM API key hashing)
   - `NEXT_PUBLIC_FIREBASE_API_KEY` (Referenced by `apps/web/apphosting.yaml`)
   - Tenant/platform provider secrets (Phase 2+: `tenant_{tenantId}_prov_{connectionId}`)

## Firebase Deployment (Rules & Indexes)
```bash
firebase use routellm221
firebase deploy --only firestore:rules,firestore:indexes,storage
```

## Frontend Deployment (Firebase App Hosting)
- Configured in `apps/web/apphosting.yaml` and `firebase.json` (`rootDir: "apps/web"`).
- Uses Next.js `output: "standalone"` with Firebase App Hosting managed rollouts.

## Backend Deployment (Google Cloud Run)
- Triggered via `infra/cloudbuild.yaml` after passing all pytest multi-tenant isolation tests and Next.js checks.
- Uses least-privilege Cloud Run service account with IAM roles limited to Firestore, Firebase Auth token verification, Firebase Storage, and Secret Manager accessor.

