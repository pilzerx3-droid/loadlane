import { existsSync } from "node:fs";
import { join } from "node:path";
import type { NextConfig } from "next";

// Next.js only reads .env files inside apps/web. The repository keeps one .env at its root, so load
// it here. Variables that are already set in the environment win.
const repositoryRoot = join(import.meta.dirname, "..", "..");
const rootEnvFile = join(repositoryRoot, ".env");
if (existsSync(rootEnvFile)) process.loadEnvFile(rootEnvFile);

// A phone on the same network opens the development server by the laptop's address (ADR 0030). Next.js
// refuses development requests from other hosts unless they are allowed here: the host of APP_URL and the
// network address that scripts/web-lan.ts passes as DEV_LAN_HOST.
const localHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);
const appHost = process.env["APP_URL"] ? new URL(process.env["APP_URL"]).hostname : undefined;
const devHosts = [appHost, process.env["DEV_LAN_HOST"]].filter(
  (host): host is string => host !== undefined && host !== "" && !localHosts.has(host),
);

const config: NextConfig = {
  poweredByHeader: false,
  allowedDevOrigins: [...new Set(devHosts)],
  serverExternalPackages: ["ioredis"],
  // The UI package is shipped as TypeScript source.
  transpilePackages: ["@loadlane/ui", "@loadlane/shared"],
  turbopack: { root: repositoryRoot },
  headers() {
    return Promise.resolve([
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "same-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          // Browsers ignore this over plain HTTP and keep using HTTPS once they saw it over HTTPS.
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
          // Location is needed only by the driver page; camera and microphone are never used.
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(self)" },
        ],
      },
    ]);
  },
};

export default config;
