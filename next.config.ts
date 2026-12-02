import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // pg has optional native requires that must not be bundled by the server build.
  serverExternalPackages: ["pg"],
};

export default nextConfig;
