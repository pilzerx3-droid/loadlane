// Signing in on the phone with a one-time code from the computer (ADR 0031). Pure functions, no React.

/** Reads what a person typed ("abcde-fghjk", with spaces) as a code, or returns null. */
export function cleanCode(input: string): string | null {
  const code = input.toUpperCase().replace(/[\s-]/g, "");
  return /^[A-HJ-NP-Z2-9]{10}$/.test(code) ? code : null;
}

/**
 * The request that redeems a code. It is a POST so the code never appears in an address or in the
 * history of the page; the server answers with a session cookie and a redirect to the start page.
 */
export function handoffRequest(serverUrl: string, code: string) {
  return {
    uri: `${serverUrl}/auth/handoff`,
    method: "POST" as const,
    body: `code=${encodeURIComponent(code)}`,
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
  };
}
