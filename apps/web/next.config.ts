import path from "path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Required for Firebase App Hosting deployment
  output: "standalone",
  outputFileTracingRoot: path.join(__dirname, "../../"),
  reactStrictMode: true,
  poweredByHeader: false,
};

export default nextConfig;
