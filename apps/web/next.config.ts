import type { NextConfig } from "next";
import path from "node:path";

const nextConfig: NextConfig = {
  allowedDevOrigins: ["10.11.12.10"],
  transpilePackages: ["@doodly/shared"],
  output: "standalone",
  outputFileTracingRoot: path.join(__dirname, "../../"),
  // Uncomment once apps/web imports @skribbl/db or @skribbl/redis in server routes:
  // serverExternalPackages: ["@prisma/client", "ioredis"],
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
