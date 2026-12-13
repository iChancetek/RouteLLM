import type { NextConfig } from "next";

let webappConfig: Record<string, string> = {};
if (process.env.FIREBASE_WEBAPP_CONFIG) {
  try {
    webappConfig = JSON.parse(process.env.FIREBASE_WEBAPP_CONFIG) as Record<string, string>;
  } catch {
    webappConfig = {};
  }
}

const nextConfig: NextConfig = {
  // Required for Firebase App Hosting deployment
  output: "standalone",
  outputFileTracingRoot: __dirname,
  serverExternalPackages: ["firebase-admin"],
  reactStrictMode: true,
  poweredByHeader: false,
  env: {
    NEXT_PUBLIC_FIREBASE_API_KEY:
      process.env.NEXT_PUBLIC_FIREBASE_API_KEY || webappConfig.apiKey || "",
    NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN:
      process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN || webappConfig.authDomain || "",
    NEXT_PUBLIC_FIREBASE_PROJECT_ID:
      process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || webappConfig.projectId || "routellm221",
    NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET:
      process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET || webappConfig.storageBucket || "",
    NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID:
      process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID ||
      webappConfig.messagingSenderId ||
      "",
    NEXT_PUBLIC_FIREBASE_APP_ID:
      process.env.NEXT_PUBLIC_FIREBASE_APP_ID || webappConfig.appId || "",
    NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID:
      process.env.NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID || webappConfig.measurementId || "",
  },
};

export default nextConfig;
