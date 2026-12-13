import type { Firestore } from "firebase-admin/firestore";

let cachedDb: Firestore | null = null;
let initAttempted = false;

/**
 * Lazily initializes Firebase Admin Cloud Firestore singleton for Copilot Vector Search.
 * Safe during `next build` (never throws if credentials are absent at build time).
 * Uses explicit service account env vars locally, or Application Default Credentials on Firebase App Hosting / GCP.
 */
export async function getFirestoreAdmin(): Promise<Firestore | null> {
  if (cachedDb) return cachedDb;
  if (initAttempted) return null;
  initAttempted = true;

  // Avoid initializing external admin SDK during Next.js static build or unit tests without creds
  if (
    process.env.NEXT_PHASE === "phase-production-build" ||
    process.env.VITEST === "true" ||
    process.env.NODE_ENV === "test"
  ) {
    return null;
  }

  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim();
  const privateKeyRaw = process.env.FIREBASE_PRIVATE_KEY?.trim();
  const hasGcpRuntime = Boolean(
    process.env.GOOGLE_APPLICATION_CREDENTIALS ||
      process.env.K_SERVICE ||
      process.env.GOOGLE_CLOUD_PROJECT ||
      process.env.FIREBASE_CONFIG
  );

  if (!clientEmail && !hasGcpRuntime) {
    return null;
  }

  try {
    const appMod = await import("firebase-admin/app");
    const fsMod = await import("firebase-admin/firestore");

    const projectId =
      process.env.FIREBASE_PROJECT_ID?.trim() ||
      process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim() ||
      "routellm221";

    let app = appMod.getApps()[0];
    if (!app) {
      if (clientEmail && privateKeyRaw) {
        const privateKey = privateKeyRaw.replace(/\\n/g, "\n");
        app = appMod.initializeApp({
          credential: appMod.cert({ projectId, clientEmail, privateKey }),
          projectId,
        });
      } else {
        // Automatic ADC on Firebase App Hosting / Google Cloud Run
        app = appMod.initializeApp({
          credential: appMod.applicationDefault(),
          projectId,
        });
      }
    }

    cachedDb = fsMod.getFirestore(app);
    return cachedDb;
  } catch {
    return null;
  }
}

