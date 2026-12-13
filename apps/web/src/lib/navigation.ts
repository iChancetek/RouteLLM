import { Permission } from "./types";

export type NavGroup =
  | "Core Platform"
  | "Routing & Intelligence"
  | "Studio & Context"
  | "Orchestration"
  | "Multi-Tenant & Billing"
  | "Security & Operations";

export interface NavItem {
  id: string;
  label: string;
  group: NavGroup;
  requiredPermission: Permission;
  phase: string;
  implementedInPhase1: boolean;
  description: string;
}

/**
 * Authoritative 30-section Enterprise Navigation Catalog (Specification Section 29).
 * Access is dynamically filtered by the authenticated user's server-verified RBAC permissions.
 */
export const ENTERPRISE_NAVIGATION: NavItem[] = [
  // Core Platform
  {
    id: "overview",
    label: "Overview",
    group: "Core Platform",
    requiredPermission: "tenant:read",
    phase: "Phase 1",
    implementedInPhase1: true,
    description: "Real Firestore-backed tenant KPIs, health, and resource summary.",
  },
  {
    id: "ai-gateway",
    label: "AI Gateway",
    group: "Core Platform",
    requiredPermission: "gateway:invoke",
    phase: "Phase 3",
    implementedInPhase1: true,
    description: "Unified OpenAI-compatible & provider-native global inference gateway.",
  },
  {
    id: "model-marketplace",
    label: "Model Marketplace",
    group: "Core Platform",
    requiredPermission: "tenant:read",
    phase: "Phase 7",
    implementedInPhase1: true,
    description: "Discover models across OpenAI, Claude, Gemini, DeepSeek, Kimi, GLM, and Llama.",
  },
  {
    id: "model-registry",
    label: "Model Registry",
    group: "Core Platform",
    requiredPermission: "providers:read",
    phase: "Phase 2",
    implementedInPhase1: true,
    description: "Serving-endpoint-aware model registry with verified provenance and architecture metadata.",
  },
  {
    id: "providers",
    label: "Providers",
    group: "Core Platform",
    requiredPermission: "providers:read",
    phase: "Phase 2",
    implementedInPhase1: true,
    description: "Manage BYOK credentials in Secret Manager, third-party hosts, and self-hosted endpoints.",
  },

  // Routing & Intelligence
  {
    id: "intelligent-router",
    label: "Intelligent Router",
    group: "Routing & Intelligence",
    requiredPermission: "policies:read",
    phase: "Phase 5",
    implementedInPhase1: true,
    description: "3-layer same-provider and cross-provider routing control plane with explainable decisions.",
  },
  {
    id: "routing-policies",
    label: "Routing Policies",
    group: "Routing & Intelligence",
    requiredPermission: "policies:read",
    phase: "Phase 5",
    implementedInPhase1: true,
    description: "Deterministic allowlists, blocklists, regional policies, and failover rules.",
  },
  {
    id: "model-intelligence",
    label: "Model Intelligence",
    group: "Routing & Intelligence",
    requiredPermission: "evaluations:read",
    phase: "Phase 8",
    implementedInPhase1: true,
    description: "Performance intelligence, shadow testing, canary promotion, and regression tracking.",
  },
  {
    id: "compare-models",
    label: "Compare Models",
    group: "Routing & Intelligence",
    requiredPermission: "evaluations:read",
    phase: "Phase 8",
    implementedInPhase1: true,
    description: "Side-by-side multi-model comparisons with latency, token, and cost telemetry.",
  },

  // Studio & Context
  {
    id: "ai-playground",
    label: "AI Playground",
    group: "Studio & Context",
    requiredPermission: "gateway:invoke",
    phase: "Phase 8",
    implementedInPhase1: true,
    description: "Interactive Direct, Auto, and Compare experimentation with private tenant histories.",
  },
  {
    id: "prompt-studio",
    label: "Prompt Studio",
    group: "Studio & Context",
    requiredPermission: "projects:read",
    phase: "Phase 11",
    implementedInPhase1: true,
    description: "Versioned prompt templates, variable schemas, A/B experiments, and rollback.",
  },
  {
    id: "context-intelligence",
    label: "Context Intelligence",
    group: "Studio & Context",
    requiredPermission: "files:read",
    phase: "Phase 10",
    implementedInPhase1: true,
    description: "Document ingestion, chunking, citations, and context-window budgeting.",
  },
  {
    id: "vector-search",
    label: "Vector Search",
    group: "Studio & Context",
    requiredPermission: "files:read",
    phase: "Phase 10",
    implementedInPhase1: true,
    description: "Firestore Vector Search with OpenAI default embeddings behind a provider-neutral interface.",
  },
  {
    id: "multimodal-engine",
    label: "Multimodal Engine",
    group: "Studio & Context",
    requiredPermission: "gateway:invoke",
    phase: "Phase 11",
    implementedInPhase1: true,
    description: "Capability-enforced routing across text, image, audio, video, and document models.",
  },

  // Orchestration
  {
    id: "agents",
    label: "Agents",
    group: "Orchestration",
    requiredPermission: "applications:read",
    phase: "Phase 12",
    implementedInPhase1: true,
    description: "Agent identities, permissions, budgets, tool allowlists, and agent-aware routing.",
  },
  {
    id: "pipelines",
    label: "Pipelines",
    group: "Orchestration",
    requiredPermission: "applications:read",
    phase: "Phase 12",
    implementedInPhase1: true,
    description: "Sequential, parallel, conditional, consensus, and human-in-the-loop workflows.",
  },

  // Multi-Tenant & Billing
  {
    id: "applications",
    label: "Applications",
    group: "Multi-Tenant & Billing",
    requiredPermission: "applications:read",
    phase: "Phase 1",
    implementedInPhase1: true,
    description: "Dynamic project & application registration for ChanceTEK and external apps.",
  },
  {
    id: "organizations",
    label: "Organizations",
    group: "Multi-Tenant & Billing",
    requiredPermission: "members:read",
    phase: "Phase 1",
    implementedInPhase1: true,
    description: "Isolated personal & organization tenant environments and RBAC member roles.",
  },
  {
    id: "api-management",
    label: "API Management",
    group: "Multi-Tenant & Billing",
    requiredPermission: "api_keys:read",
    phase: "Phase 1",
    implementedInPhase1: true,
    description: "Cryptographically secure hashed API keys, scopes, rotation, and revocation.",
  },
  {
    id: "usage",
    label: "Usage",
    group: "Multi-Tenant & Billing",
    requiredPermission: "usage:read",
    phase: "Phase 9",
    implementedInPhase1: true,
    description: "Real Firestore-backed token, image, audio, and request metering analytics.",
  },
  {
    id: "cost-intelligence",
    label: "Cost Intelligence",
    group: "Multi-Tenant & Billing",
    requiredPermission: "billing:read",
    phase: "Phase 9",
    implementedInPhase1: true,
    description: "Provider cost vs customer charge attribution, margin, and budget alerts.",
  },
  {
    id: "billing",
    label: "Billing",
    group: "Multi-Tenant & Billing",
    requiredPermission: "billing:read",
    phase: "Phase 9",
    implementedInPhase1: true,
    description: "Firestore-native immutable billing ledger, credit balances, and atomic reservations.",
  },

  // Security & Operations
  {
    id: "evaluations",
    label: "Evaluations",
    group: "Security & Operations",
    requiredPermission: "evaluations:read",
    phase: "Phase 8",
    implementedInPhase1: true,
    description: "Deterministic, rule-based, human, and optional LLM-judge evaluation suites.",
  },
  {
    id: "benchmarks",
    label: "Benchmarks",
    group: "Security & Operations",
    requiredPermission: "evaluations:read",
    phase: "Phase 8",
    implementedInPhase1: true,
    description: "Repeatable tenant-isolated benchmark datasets stored in Firebase Storage.",
  },
  {
    id: "cache-management",
    label: "Cache Management",
    group: "Security & Operations",
    requiredPermission: "policies:read",
    phase: "Phase 9",
    implementedInPhase1: true,
    description: "Tenant-isolated exact and semantic caching with strict prompt/model versioning.",
  },
  {
    id: "security",
    label: "Security",
    group: "Security & Operations",
    requiredPermission: "tenant:manage",
    phase: "Phase 1",
    implementedInPhase1: true,
    description: "Multi-tenant isolation posture, Firebase App Check, and Secret Manager safeguards.",
  },
  {
    id: "governance",
    label: "Governance",
    group: "Security & Operations",
    requiredPermission: "tenant:manage",
    phase: "Phase 13",
    implementedInPhase1: true,
    description: "PII redaction rules, regional processing controls, and retention workflows.",
  },
  {
    id: "observability",
    label: "Observability",
    group: "Security & Operations",
    requiredPermission: "usage:read",
    phase: "Phase 6",
    implementedInPhase1: true,
    description: "Native OpenTelemetry traces, TTFT/TPS telemetry, and provider circuit breakers.",
  },
  {
    id: "audit-logs",
    label: "Audit Logs",
    group: "Security & Operations",
    requiredPermission: "audit:read",
    phase: "Phase 1",
    implementedInPhase1: true,
    description: "Immutable tenant-scoped governance trail persisted exclusively in Firestore.",
  },
  {
    id: "settings",
    label: "Settings",
    group: "Security & Operations",
    requiredPermission: "tenant:read",
    phase: "Phase 1 / 15",
    implementedInPhase1: true,
    description: "Workspace configuration and Integrations → WYRES / OTLP observability setup.",
  },
];

export const NAV_GROUPS: NavGroup[] = [
  "Core Platform",
  "Routing & Intelligence",
  "Studio & Context",
  "Orchestration",
  "Multi-Tenant & Billing",
  "Security & Operations",
];

export function filterNavigationByPermissions(permissions: Permission[]): NavItem[] {
  const allowed = new Set<Permission>(permissions);
  return ENTERPRISE_NAVIGATION.filter((item) => allowed.has(item.requiredPermission));
}

export function getNavItemById(id: string): NavItem | undefined {
  return ENTERPRISE_NAVIGATION.find((item) => item.id === id);
}

