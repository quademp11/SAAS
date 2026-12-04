import path from "node:path";
import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

// The settings engine, brand strings and email outbox are shared source in this
// repository, so the admin app compiles files above its own directory.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const nextConfig: NextConfig = {
  turbopack: { root },
  outputFileTracingRoot: root,
};

export default nextConfig;
