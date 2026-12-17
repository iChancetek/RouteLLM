import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  Unsubscribe,
} from "firebase/firestore";
import { getFirebaseDb, isFirebaseClientConfigured } from "@/lib/firebase/client";
import {
  ApiKeyRecord,
  ApplicationRecord,
  ProjectRecord,
  ProviderConnectionRecord,
  RequestTraceRecord,
  UsageMeteringRecord,
} from "@/lib/types";

export interface LiveUsageAggregateSnapshot {
  totalRequests: number;
  succeededRequests: number;
  totalTokens: number;
  estimatedCostUsd: number;
  actualCostUsd?: number | null;
  averageLatencyMs: number | null;
  successRate: number | null;
  updatedAt?: string;
}

/**
 * Recursively converts Firestore Timestamp objects into ISO-8601 strings
 * so snapshot documents match the exact TypeScript interfaces returned by FastAPI.
 */
export function normalizeFirestoreData<T = unknown>(input: unknown): T {
  if (input === null || input === undefined) return input as T;
  if (typeof input !== "object") return input as T;

  const maybeTs = input as { toDate?: () => Date; seconds?: number; nanoseconds?: number };
  if (typeof maybeTs.toDate === "function") {
    try {
      return maybeTs.toDate().toISOString() as T;
    } catch {
      return new Date().toISOString() as T;
    }
  }
  if (
    typeof maybeTs.seconds === "number" &&
    typeof maybeTs.nanoseconds === "number" &&
    Object.keys(input as Record<string, unknown>).length <= 2
  ) {
    return new Date(
      maybeTs.seconds * 1000 + Math.floor(maybeTs.nanoseconds / 1_000_000)
    ).toISOString() as T;
  }

  if (Array.isArray(input)) {
    return input.map((item) => normalizeFirestoreData(item)) as T;
  }

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    out[k] = normalizeFirestoreData(v);
  }
  return out as T;
}

export function parseAggregateDoc(raw: Record<string, unknown>): LiveUsageAggregateSnapshot {
  const totalRequests = Number(raw.totalRequests ?? 0);
  const succeededRequests = Number(raw.succeededRequests ?? 0);
  const totalTokens = Number(raw.totalTokens ?? 0);
  const estimatedCostUsd = Number(raw.estimatedCostUsd ?? 0);
  const totalLatencyMs = Number(raw.totalLatencyMs ?? 0);
  const actualCostRaw = raw.actualCostUsd;

  return {
    totalRequests,
    succeededRequests,
    totalTokens,
    estimatedCostUsd: Number(estimatedCostUsd.toFixed(6)),
    actualCostUsd:
      typeof actualCostRaw === "number" && Number.isFinite(actualCostRaw) ? actualCostRaw : null,
    averageLatencyMs:
      totalRequests > 0 && totalLatencyMs > 0
        ? Number((totalLatencyMs / totalRequests).toFixed(2))
        : null,
    successRate:
      totalRequests > 0 ? Number((succeededRequests / totalRequests).toFixed(4)) : null,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : undefined,
  };
}

export interface TenantRealtimeCallbacks {
  onAggregate?: (agg: LiveUsageAggregateSnapshot) => void;
  onUsage?: (records: UsageMeteringRecord[]) => void;
  onRequests?: (records: RequestTraceRecord[]) => void;
  onProviders?: (records: ProviderConnectionRecord[]) => void;
  onApplications?: (records: ApplicationRecord[]) => void;
  onProjects?: (records: ProjectRecord[]) => void;
  onApiKeys?: (records: ApiKeyRecord[]) => void;
  onStatusChange?: (status: "live_push" | "fallback") => void;
  onLiveEvent?: (source: string) => void;
  usageLimit?: number;
  requestsLimit?: number;
}

/**
 * Subscribes directly to Firebase Cloud Firestore real-time WebSocket snapshots
 * for the active tenant (`tenants/{tenantId}/*`), strictly enforced by `firestore.rules`.
 * Updates dashboards in sub-second real time whenever any external platform, Copilot,
 * agent, or API key executes a request through RouteLLM Gateway.
 */
export function subscribeTenantRealtimeTelemetry(
  tenantId: string,
  callbacks: TenantRealtimeCallbacks
): Unsubscribe {
  if (!tenantId || !isFirebaseClientConfigured()) {
    callbacks.onStatusChange?.("fallback");
    return () => {};
  }

  let db;
  try {
    db = getFirebaseDb();
  } catch {
    callbacks.onStatusChange?.("fallback");
    return () => {};
  }

  const unsubs: Unsubscribe[] = [];
  let connectedStreams = 0;

  const markConnected = (source: string) => {
    connectedStreams += 1;
    if (connectedStreams >= 1) {
      callbacks.onStatusChange?.("live_push");
    }
    callbacks.onLiveEvent?.(source);
  };

  if (callbacks.onAggregate) {
    const aggRef = doc(db, "tenants", tenantId, "usageAggregates", "lifetime");
    unsubs.push(
      onSnapshot(
        aggRef,
        (snap) => {
          if (snap.exists()) {
            const normalized = normalizeFirestoreData<Record<string, unknown>>(snap.data());
            callbacks.onAggregate?.(parseAggregateDoc(normalized));
          }
          markConnected("usageAggregates");
        },
        () => {
          // Graceful degradation to gateway REST polling if Firestore rules disallow
        }
      )
    );
  }

  if (callbacks.onUsage) {
    const usageQ = query(
      collection(db, "tenants", tenantId, "usage"),
      orderBy("createdAt", "desc"),
      limit(callbacks.usageLimit ?? 250)
    );
    unsubs.push(
      onSnapshot(
        usageQ,
        (snap) => {
          const items = snap.docs.map((d) =>
            normalizeFirestoreData<UsageMeteringRecord>(d.data())
          );
          callbacks.onUsage?.(items);
          markConnected("usage");
        },
        () => {
          // fallback silently
        }
      )
    );
  }

  if (callbacks.onRequests) {
    const reqQ = query(
      collection(db, "tenants", tenantId, "requests"),
      orderBy("createdAt", "desc"),
      limit(callbacks.requestsLimit ?? 200)
    );
    unsubs.push(
      onSnapshot(
        reqQ,
        (snap) => {
          const items = snap.docs.map((d) =>
            normalizeFirestoreData<RequestTraceRecord>(d.data())
          );
          callbacks.onRequests?.(items);
          markConnected("requests");
        },
        () => {
          // Analyst+ role required in firestore.rules; fail gracefully for lower roles
        }
      )
    );
  }

  if (callbacks.onProviders) {
    const provQ = query(
      collection(db, "tenants", tenantId, "providers"),
      orderBy("createdAt", "desc"),
      limit(50)
    );
    unsubs.push(
      onSnapshot(
        provQ,
        (snap) => {
          const items = snap.docs.map((d) =>
            normalizeFirestoreData<ProviderConnectionRecord>(d.data())
          );
          callbacks.onProviders?.(items);
          markConnected("providers");
        },
        () => {
          // Developer+ role required in firestore.rules
        }
      )
    );
  }

  if (callbacks.onApplications) {
    const appQ = query(
      collection(db, "tenants", tenantId, "applications"),
      orderBy("createdAt", "desc"),
      limit(200)
    );
    unsubs.push(
      onSnapshot(
        appQ,
        (snap) => {
          const items = snap.docs.map((d) =>
            normalizeFirestoreData<ApplicationRecord>(d.data())
          );
          callbacks.onApplications?.(items);
          markConnected("applications");
        },
        () => {
          // fallback silently
        }
      )
    );
  }

  if (callbacks.onProjects) {
    const projQ = query(
      collection(db, "tenants", tenantId, "projects"),
      orderBy("createdAt", "desc"),
      limit(100)
    );
    unsubs.push(
      onSnapshot(
        projQ,
        (snap) => {
          const items = snap.docs.map((d) =>
            normalizeFirestoreData<ProjectRecord>(d.data())
          );
          callbacks.onProjects?.(items);
          markConnected("projects");
        },
        () => {
          // fallback silently
        }
      )
    );
  }

  if (callbacks.onApiKeys) {
    const keyQ = query(
      collection(db, "tenants", tenantId, "apiKeys"),
      orderBy("createdAt", "desc"),
      limit(100)
    );
    unsubs.push(
      onSnapshot(
        keyQ,
        (snap) => {
          const items = snap.docs.map((d) => normalizeFirestoreData<ApiKeyRecord>(d.data()));
          callbacks.onApiKeys?.(items);
          markConnected("apiKeys");
        },
        () => {
          // Developer+ role required in firestore.rules
        }
      )
    );
  }

  return () => {
    for (const unsub of unsubs) {
      try {
        unsub();
      } catch {
        // ignore cleanup errors
      }
    }
  };
}

