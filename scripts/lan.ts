import { networkInterfaces, type NetworkInterfaceInfo } from "node:os";

// Finds the address of this computer on the local network, so a phone on the same Wi-Fi can reach the
// development servers (ADR 0030). Virtual adapters (WSL, Hyper-V, Docker, VPN) are skipped: a phone
// cannot reach them.

const VIRTUAL =
  /(vethernet|wsl|hyper-v|docker|virtualbox|vmware|vpn|tailscale|loopback|bluetooth)/i;

function isPrivate(address: string): boolean {
  if (address.startsWith("10.") || address.startsWith("192.168.")) return true;
  const match = /^172\.(\d+)\./.exec(address);
  return match !== null && Number(match[1]) >= 16 && Number(match[1]) <= 31;
}

export function lanAddresses(
  interfaces: Record<string, NetworkInterfaceInfo[] | undefined> = networkInterfaces(),
): { name: string; address: string }[] {
  const found: { name: string; address: string }[] = [];
  for (const [name, list] of Object.entries(interfaces)) {
    if (VIRTUAL.test(name)) continue;
    for (const item of list ?? []) {
      if (item.family === "IPv4" && !item.internal && isPrivate(item.address)) {
        found.push({ name, address: item.address });
      }
    }
  }
  return found;
}

/** The address to use: the one given in LAN_IP, or the only candidate, or the first with a note. */
export function pickLanAddress(): { address: string; note?: string } {
  const forced = process.env["LAN_IP"];
  if (forced) return { address: forced };
  const candidates = lanAddresses();
  const first = candidates[0];
  if (!first) {
    throw new Error(
      "No local network address found. Connect this computer to the same Wi-Fi or network as your phone, or set LAN_IP.",
    );
  }
  return candidates.length > 1
    ? {
        address: first.address,
        note: `Several network addresses found (${candidates.map((c) => `${c.name}: ${c.address}`).join(", ")}). Using ${first.address}. Set LAN_IP to choose another.`,
      }
    : { address: first.address };
}
