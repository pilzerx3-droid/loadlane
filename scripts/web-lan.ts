import { spawn, spawnSync } from "node:child_process";
import { join } from "node:path";
import { pickLanAddress } from "./lan.ts";

// Starts the web app so that a phone on the same network can open it (ADR 0030): it listens on all
// addresses and tells the sign-in flow that its address is the laptop's network address. Use this
// instead of `pnpm web:dev` while testing on the phone; sign in at the printed address, not localhost.
// It starts Next.js through Node directly, so it works in a terminal that cannot find pnpm.

const port = process.env["WEB_PORT"] ?? "3000";
const { address, note } = pickLanAddress();
const appUrl = `http://${address}:${port}`;
const web = join(import.meta.dirname, "..", "apps", "web");

console.log(`\nLoadlane web app for your phone: ${appUrl}`);
if (note) console.log(note);
console.log(`\nSign-in must allow this address. In ZITADEL, on the application, add:`);
console.log(`  Redirect URI:             ${appUrl}/auth/callback`);
console.log(`  Post-logout redirect URI: ${appUrl}/`);
console.log(`Open ${appUrl} on this computer too (not localhost) so the sign-in matches.\n`);

// What `pnpm dev` does first: copy the map worker file next to the app.
spawnSync(process.execPath, [join(web, "scripts", "copy-map-worker.mjs")], {
  cwd: web,
  stdio: "inherit",
});

const child = spawn(
  process.execPath,
  [
    join(web, "node_modules", "next", "dist", "bin", "next"),
    "dev",
    "--port",
    port,
    "--hostname",
    "0.0.0.0",
  ],
  { cwd: web, stdio: "inherit", env: { ...process.env, APP_URL: appUrl } },
);
child.on("exit", (code) => process.exit(code ?? 0));
