import { spawn, spawnSync } from "node:child_process";
import { join } from "node:path";

// Starts the PRODUCTION build of the web app for access from outside, for example through a Tailscale
// Funnel (docs/external-access.md). Usage: node scripts/web-public.ts https://<name>.<tailnet>.ts.net
//
// What differs from `web:lan`: it is the optimized production build, not the development server; the
// phone one-time-code sign-in stays OFF (it is development only); and APP_URL is the public address, so
// sign-in returns there. That address must be registered as a redirect address at the identity provider
// (<address>/auth/callback) and as a post-logout address (<address>/). Only the web app is exposed: it
// talks to the API on this computer, which stays unreachable from outside.

const publicUrl = process.argv[2] ?? process.env["PUBLIC_URL"] ?? "";
let origin: string;
try {
  const parsed = new URL(publicUrl);
  if (parsed.protocol !== "https:" || parsed.pathname !== "/" || parsed.search || parsed.hash) {
    throw new Error("not an origin");
  }
  origin = parsed.origin;
} catch {
  console.error(
    "Give the public https address, for example: node scripts/web-public.ts https://my-pc.tail1234.ts.net",
  );
  process.exit(1);
}

const port = process.env["WEB_PORT"] ?? "3000";
const web = join(import.meta.dirname, "..", "apps", "web");
const next = join(web, "node_modules", "next", "dist", "bin", "next");
const env = { ...process.env, APP_URL: origin, NODE_ENV: "production" } as NodeJS.ProcessEnv;
delete env["PHONE_HANDOFF"];
delete env["DEV_LAN_HOST"];

console.log(`\nBuilding the web app for ${origin} ...`);
spawnSync(process.execPath, [join(web, "scripts", "copy-map-worker.mjs")], {
  cwd: web,
  stdio: "inherit",
});
const build = spawnSync(process.execPath, [next, "build"], { cwd: web, stdio: "inherit", env });
if (build.status !== 0) {
  console.error("The build failed. Nothing was started.");
  process.exit(build.status ?? 1);
}

console.log(`\nWeb app is starting on port ${port}. Public address: ${origin}`);
console.log(
  `Register at the identity provider: ${origin}/auth/callback (redirect) and ${origin}/ (post-logout).\n`,
);
const child = spawn(process.execPath, [next, "start", "--port", port], {
  cwd: web,
  stdio: "inherit",
  env,
});
child.on("exit", (code) => process.exit(code ?? 0));
