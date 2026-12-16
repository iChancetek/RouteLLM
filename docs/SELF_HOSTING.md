# Self-Hosting RouteLLM on Your Own Infrastructure

RouteLLM runs natively inside your own VPC, Docker host, Kubernetes cluster, or Google Cloud project so your provider API keys, virtual keys, MCP tool credentials, and prompts remain inside your security boundary.

---

## 1. Prerequisites
- Docker & Docker Compose v2
- A Firebase project (`Firebase Authentication`, `Cloud Firestore`, and `Cloud Storage for Firebase`) — RouteLLM uses Cloud Firestore exclusively as its system of record.
- A `.env.local` file at the repository root (never committed to Git):
  ```env
  FIREBASE_PROJECT_ID=your-firebase-project
  FIREBASE_CLIENT_EMAIL=firebase-adminsdk-...@your-firebase-project.iam.gserviceaccount.com
  FIREBASE_PRIVATE_KEY="<YOUR_FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY>"
  ROUTELLM_API_KEY_PEPPER=replace-with-64-char-random-hex
  ROUTELLM_CORS_ORIGINS=https://your-domain.example,http://localhost:3000
  NEXT_PUBLIC_GATEWAY_URL=http://localhost:8000
  NEXT_PUBLIC_FIREBASE_API_KEY=...
  NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=your-firebase-project.firebaseapp.com
  NEXT_PUBLIC_FIREBASE_PROJECT_ID=your-firebase-project
  NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET=your-firebase-project.firebasestorage.app
  NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID=...
  NEXT_PUBLIC_FIREBASE_APP_ID=...
  ```

---

## 2. Launch RouteLLM Self-Hosted (1 Command)

### Gateway + Web Console
```bash
docker compose -f docker-compose.selfhost.yml up -d --build
```
- **Web Console:** `http://localhost:3000`
- **Unified AI & MCP Gateway:** `http://localhost:8000/v1` (`GET /v1/health`)

### With Private Local LLM Server (Zero-Leakage / PII Privacy Lock)
```bash
docker compose -f docker-compose.selfhost.yml --profile local-llm up -d --build
docker exec routellm-local-llm ollama pull llama3.2
```
Then in RouteLLM → **Providers**, add an **OpenAI-Compatible** (or **Self-Hosted vLLM / SGLang**) provider pointing to `http://local-llm:11434/v1` and enable **PII Privacy Lock** (`blockExternalOnSensitiveData: true`) under **Routing Policies** so prompts containing sensitive PII never leave your network.

---

## 3. Connect Your Apps, Virtual Keys & MCP Tools
1. **Virtual API Keys (`API Management`):** Issue scoped `rllm_live_*` virtual keys per team, app, or agent with per-key RPM rate limits, model/provider allowlists, and USD budget caps.
2. **Central MCP Gateway (`Agents & Pipelines` → `MCP Gateway`):** Register internal or remote MCP JSON-RPC servers behind `/v1/mcp/servers/{serverId}/invoke` to enforce virtual-key auth, tool allowlists, rate limits, and Firestore audit logs.
3. **Secret Isolation:** Set `ROUTELLM_USE_GCP_SECRET_MANAGER=true` on GCP/Cloud Run, or use the built-in Fernet-encrypted local vault (`ROUTELLM_USE_GCP_SECRET_MANAGER=false`) backed by `ROUTELLM_API_KEY_PEPPER` for air-gapped Docker/K8s deployments.
