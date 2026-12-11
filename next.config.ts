import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // pg has optional native requires that must not be bundled by the server build.
  serverExternalPackages: ["pg"],
  async headers() {
    // A public invoice link is a credential, not a web page: keep it out of
    // search indexes and out of the Referer header of any link it holds.
    const privateHeaders = [
      { key: "x-robots-tag", value: "noindex, nofollow, noarchive, nosnippet" },
      { key: "referrer-policy", value: "no-referrer" },
    ];
    return [
      { source: "/i/:path*", headers: privateHeaders },
      { source: "/api/public/:path*", headers: privateHeaders },
    ];
  },
};
