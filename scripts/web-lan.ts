import { spawn, spawnSync } from "node:child_process";
import { join } from "node:path";
import { pickLanAddress } from "./lan.ts";

// Starts the web app so that a phone on the same network can open it (ADR 0030, ADR 0031). It listens on
// all addresses and allows the laptop's network address for development. The sign-in stays on
// localhost, which is the address registered at the identity provider: you sign in on this computer, and
// the phone gets its session with a one-time code (page /phone). It starts Next.js through Node directly,
// so it works in a terminal that cannot find pnpm.

const port = process.env["WEB_PORT"] ?? "3000";
const { address, note } = pickLanAddress();
const appUrl = `http://${address}:${port}`;
const web = join(import.meta.dirname, "..", "apps", "web");

console.log(`\nLoadlane web app for your phone: ${appUrl}`);
if (note) console.log(note);
console.log(
  `\nSign in on THIS computer at http://localhost:${port} (nothing to change at the identity provider).`,
);
console.log(
  `Then open the page "Phone" (http://localhost:${port}/phone), create a code and type it into the app.\n`,
);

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
  {
    cwd: web,
    stdio: "inherit",
    // PHONE_HANDOFF switches on the one-time-code sign-in for the phone (development only).
    env: { ...process.env, PHONE_HANDOFF: "1", DEV_LAN_HOST: address },
  },
);
child.on("exit", (code) => process.exit(code ?? 0));
