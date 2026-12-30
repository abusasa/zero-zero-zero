import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: [
    "@zzz/db",
    "@zzz/core",
    "@zzz/driver-search",
    "@zzz/driver-browser",
    "@zzz/driver-messaging",
    "@zzz/driver-mcp",
    "playwright",
  ],
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
