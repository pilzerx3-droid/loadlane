// The address of the Loadlane web app that this phone app shows. Pure functions, no React.

/**
 * Turns what a person typed into a clean address, or returns null when it cannot be one.
 * "192.168.2.250:3000" becomes "http://192.168.2.250:3000"; a missing scheme means http because the
 * development server on a laptop has no certificate. Only http and https are accepted; paths, queries and
 * credentials are dropped, because the app always starts at the root of the site.
 */
export function normalizeServerUrl(input: string): string | null {
  const text = input.trim();
  if (text === "") return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `http://${text}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.hostname === "") return null;
  return url.origin;
}

/** True when `address` is on the same origin as the server, so the app may trust messages from it. */
export function isSameOrigin(address: string | undefined, serverUrl: string): boolean {
  if (!address) return false;
  try {
    return new URL(address).origin === new URL(serverUrl).origin;
  } catch {
    return false;
  }
}

/** The app starts here when nothing was saved: the address the start script put into the environment. */
export function defaultServerUrl(environmentValue: string | undefined): string | null {
  return environmentValue ? normalizeServerUrl(environmentValue) : null;
}
