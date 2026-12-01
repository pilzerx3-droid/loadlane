import { spawn } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { pickLanAddress } from "./lan.ts";

// Starts Expo for Expo Go on the phone (ADR 0030). It writes the address of the web app (this computer on
// the local network) into apps/mobile/.env, so the app opens Loadlane without typing, then starts Expo.
// The QR code appears in this terminal; scan it with the Camera app on the iPhone. Expo is started through
// Node directly, so it works in a terminal that cannot find npx.

const mobile = join(import.meta.dirname, "..", "apps", "mobile");
const expoCli = join(mobile, "node_modules", "expo", "bin", "cli");
if (!existsSync(expoCli)) {
  console.error("The phone app is not installed yet. Run once: pnpm mobile:install");
  process.exit(1);
}
const port = process.env["WEB_PORT"] ?? "3000";
const { address, note } = pickLanAddress();
const url = `http://${address}:${port}`;
writeFileSync(join(mobile, ".env"), `EXPO_PUBLIC_LOADLANE_URL=${url}\n`, "utf8");

console.log(`\nThe phone app will open: ${url}`);
if (note) console.log(note);
console.log("The web app must be running (pnpm web:lan or: node scripts/web-lan.ts)\n");

// Expo asks a question when its usual port is taken, and a script cannot answer it: pick a free port here.
function isFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once("error", () => resolve(false));
    // No host: listens on every address, IPv4 and IPv6, like Expo does.
    server.listen(port, () => server.close(() => resolve(true)));
  });
}
let metroPort = 8081;
while (!(await isFree(metroPort)) && metroPort < 8100) metroPort += 1;
console.log(`Expo (Metro) port: ${metroPort}\n`);

const child = spawn(process.execPath, [expoCli, "start", "--lan", "--port", String(metroPort)], {
  cwd: mobile,
  stdio: "inherit",
  env: { ...process.env, REACT_NATIVE_PACKAGER_HOSTNAME: address },
});
child.on("exit", (code) => process.exit(code ?? 0));
