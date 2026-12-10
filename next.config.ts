import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["pg"],
  // Next.js 16 blocks dev HMR from 127.0.0.1, which leaves the page unhydrated.
  allowedDevOrigins: ["127.0.0.1"],
};

export default nextConfig;
