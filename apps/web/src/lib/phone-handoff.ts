import { loadSession, type AuthDeps } from "./auth-routes";
import { cookieNames, serializeCookie } from "./cookies";
import type { SessionData } from "./session-store";

// Signing in on a phone without registering the phone's address at the identity provider (ADR 0031).
// DEVELOPMENT ONLY. A person who is signed in on the computer asks for a one-time code, types it into the
// phone app, and the phone gets its own session with the same access. It exists because a development
// computer is reached by a network address that the provider does not know. It is off unless the start
// script switches it on, and never in production.

export const HANDOFF_TTL_SECONDS = 120;
export const MAX_ATTEMPTS_PER_MINUTE = 10;
/** A phone session needs at least this much access token life left to be worth creating. */
const MIN_REMAINING_SECONDS = 120;

export function handoffEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env["PHONE_HANDOFF"] === "1" && env["NODE_ENV"] !== "production";
}

/**
 * What the phone gets: the access token and who it is, nothing else. No refresh token, because the identity
 * provider rotates them and two sessions would fight over one; so the phone is signed in until the access
 * token runs out, then asks for a new code. No ID token either.
 */
export function phoneSessionFrom(session: SessionData): SessionData {
  return {
    accessToken: session.accessToken,
    accessTokenExpiresAt: session.accessTokenExpiresAt,
    subject: session.subject,
    ...(session.activeOrganizationId ? { activeOrganizationId: session.activeOrganizationId } : {}),
  };
}

export type CreateCodeResult =
  | { status: "ok"; code: string; expiresInSeconds: number }
  | { status: "not_signed_in" | "disabled" | "session_too_short" };

export async function createPhoneCode(
  sessionId: string | undefined,
  deps: AuthDeps,
  nowSeconds: number = Math.floor(Date.now() / 1000),
  env: Record<string, string | undefined> = process.env,
): Promise<CreateCodeResult> {
  if (!handoffEnabled(env)) return { status: "disabled" };
  const session = await loadSession(sessionId, deps, nowSeconds);
  if (!session) return { status: "not_signed_in" };
  if (session.accessTokenExpiresAt - nowSeconds < MIN_REMAINING_SECONDS) {
    return { status: "session_too_short" };
  }
  const code = await deps.store.createHandoff(phoneSessionFrom(session), HANDOFF_TTL_SECONDS);
  return { status: "ok", code, expiresInSeconds: HANDOFF_TTL_SECONDS };
}

export type RedeemResult =
  | { status: "ok"; setCookie: string }
  | { status: "invalid" }
  | { status: "too_many" }
  | { status: "disabled" };

/** Turns a code into a session for the phone. Counts every try, so guessing is stopped. */
export async function redeemPhoneCode(
  code: string,
  deps: AuthDeps,
  nowSeconds: number = Math.floor(Date.now() / 1000),
  env: Record<string, string | undefined> = process.env,
): Promise<RedeemResult> {
  if (!handoffEnabled(env)) return { status: "disabled" };
  const attempts = await deps.store.countHandoffAttempt(60);
  if (attempts > MAX_ATTEMPTS_PER_MINUTE) return { status: "too_many" };
  const data = await deps.store.takeHandoff(code);
  if (!data) return { status: "invalid" };
  const remaining = data.accessTokenExpiresAt - nowSeconds;
  if (remaining < 60) return { status: "invalid" };
  const lifetime = Math.min(remaining, deps.config.sessionTtlSeconds);
  const id = await deps.store.createSession(data, lifetime);
  const secure = deps.config.secureCookies;
  return {
    status: "ok",
    setCookie: serializeCookie(cookieNames(secure).session, id, {
      maxAgeSeconds: lifetime,
      secure,
    }),
  };
}
