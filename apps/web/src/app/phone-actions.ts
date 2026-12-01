"use server";

import { cookies } from "next/headers";
import { getAuthDeps } from "../lib/deps";
import { cookieNames } from "../lib/cookies";
import { createPhoneCode } from "../lib/phone-handoff";
import { formatHandoffCode } from "../lib/session-store";

export interface PhoneCodeState {
  code?: string;
  expiresInSeconds?: number;
  message?: string;
}

const MESSAGES = {
  not_signed_in: "Please sign in again.",
  disabled: "Phone sign-in is not switched on. Start the web app with: node scripts/web-lan.ts",
  session_too_short: "Your sign-in is about to run out. Sign in again, then ask for a code.",
} as const;

/** Makes a one-time code for the phone (development only, ADR 0031). */
export async function createPhoneCodeAction(): Promise<PhoneCodeState> {
  const deps = getAuthDeps();
  const sessionId = (await cookies()).get(cookieNames(deps.config.secureCookies).session)?.value;
  const result = await createPhoneCode(sessionId, deps);
  if (result.status !== "ok") return { message: MESSAGES[result.status] };
  return { code: formatHandoffCode(result.code), expiresInSeconds: result.expiresInSeconds };
}
