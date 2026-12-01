import { loadSession, type AuthDeps } from "./auth-routes";
import { cookieNames, serializeCookie } from "./cookies";
import { createDriverLink } from "./driver-links";
import type { HandoffPayload, SessionData } from "./session-store";

// Signing in on a phone without registering the phone's address at the identity provider (ADR 0031).
// DEVELOPMENT ONLY. A person who is signed in on the computer asks for a one-time code and types it into
// the phone app. There are two kinds of code:
//   dispatcher: the phone gets its own session with the same access, and opens the dashboard.
//   driver:     for one transport. A Driver Link is created and the phone opens the driver app. The phone
//               gets no staff session at all; a driver needs only the link.
// It is off unless the start script switches it on, and never in production.

export const HANDOFF_TTL_SECONDS = 120;
export const MAX_ATTEMPTS_PER_MINUTE = 10;
/** A phone session needs at least this much access token life left to be worth creating. */
const MIN_REMAINING_SECONDS = 120;

export function handoffEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env["PHONE_HANDOFF"] === "1" && env["NODE_ENV"] !== "production";
}

/**
 * What a dispatcher's phone gets: the access token and who it is, nothing else. No refresh token, because
 * the identity provider rotates them and two sessions would fight over one; so the phone is signed in until
 * the access token runs out, then asks for a new code. No ID token either.
 */
export function phoneSessionFrom(session: SessionData): SessionData {
  return {
    accessToken: session.accessToken,
    accessTokenExpiresAt: session.accessTokenExpiresAt,
    subject: session.subject,
    ...(session.activeOrganizationId ? { activeOrganizationId: session.activeOrganizationId } : {}),
  };
}

export type CodeRequest = { role: "dispatcher" } | { role: "driver"; transportId: string };

export type CreateCodeResult =
  | { status: "ok"; code: string; expiresInSeconds: number }
  | {
      status:
        | "not_signed_in"
        | "disabled"
        | "session_too_short"
        | "forbidden"
        | "not_found"
        | "closed"
        | "unavailable";
    };

export async function createPhoneCode(
  sessionId: string | undefined,
  request: CodeRequest,
  deps: AuthDeps,
  nowSeconds: number = Math.floor(Date.now() / 1000),
  env: Record<string, string | undefined> = process.env,
  fetchFn: typeof fetch = fetch,
): Promise<CreateCodeResult> {
  if (!handoffEnabled(env)) return { status: "disabled" };
  const session = await loadSession(sessionId, deps, nowSeconds);
  if (!session) return { status: "not_signed_in" };

  let payload: HandoffPayload;
  if (request.role === "dispatcher") {
    if (session.accessTokenExpiresAt - nowSeconds < MIN_REMAINING_SECONDS) {
      return { status: "session_too_short" };
    }
    payload = { kind: "session", session: phoneSessionFrom(session) };
  } else {
    // The Driver Link is made through the API as the signed-in person, so the same permissions apply.
    const link = await createDriverLink(sessionId, request.transportId, deps, fetchFn);
    if (link.status === "signed_out") return { status: "not_signed_in" };
    if (link.status !== "created") return { status: link.status };
    payload = { kind: "driver", path: new URL(link.url).pathname };
  }
  const code = await deps.store.createHandoff(payload, HANDOFF_TTL_SECONDS);
  return { status: "ok", code, expiresInSeconds: HANDOFF_TTL_SECONDS };
}

export type RedeemResult =
  /** `setCookie` is empty for a driver: the Driver Link in the address is the whole access. */
  | { status: "ok"; location: string; setCookie?: string }
  | { status: "invalid" }
  | { status: "too_many" }
  | { status: "disabled" };

/** Turns a code into what the phone needs. Counts every try, so guessing is stopped. */
export async function redeemPhoneCode(
  code: string,
  deps: AuthDeps,
  nowSeconds: number = Math.floor(Date.now() / 1000),
  env: Record<string, string | undefined> = process.env,
): Promise<RedeemResult> {
  if (!handoffEnabled(env)) return { status: "disabled" };
  const attempts = await deps.store.countHandoffAttempt(60);
  if (attempts > MAX_ATTEMPTS_PER_MINUTE) return { status: "too_many" };
  const payload = await deps.store.takeHandoff(code);
  if (!payload) return { status: "invalid" };
  if (payload.kind === "driver") return { status: "ok", location: payload.path };

  const remaining = payload.session.accessTokenExpiresAt - nowSeconds;
  if (remaining < 60) return { status: "invalid" };
  const lifetime = Math.min(remaining, deps.config.sessionTtlSeconds);
  const id = await deps.store.createSession(payload.session, lifetime);
  const secure = deps.config.secureCookies;
  return {
    status: "ok",
    location: "/",
    setCookie: serializeCookie(cookieNames(secure).session, id, {
      maxAgeSeconds: lifetime,
      secure,
    }),
  };
}
