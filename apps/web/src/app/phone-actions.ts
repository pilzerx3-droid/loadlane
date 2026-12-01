"use server";

import { cookies } from "next/headers";
import { getAuthDeps } from "../lib/deps";
import { cookieNames } from "../lib/cookies";
import { createPhoneCode, type CodeRequest } from "../lib/phone-handoff";
import { formatHandoffCode } from "../lib/session-store";

export interface PhoneCodeState {
  code?: string;
  /** What the code opens, for the text next to it. */
  role?: "dispatcher" | "driver";
  expiresInSeconds?: number;
  message?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MESSAGES = {
  not_signed_in: "Please sign in again.",
  disabled: "Phone sign-in is not switched on. Start the web app with: node scripts/web-lan.ts",
  session_too_short: "Your sign-in is about to run out. Sign in again, then ask for a code.",
  forbidden: "Your roles do not allow creating a Driver Link for this transport.",
  not_found: "This transport no longer exists.",
  closed: "This transport is finished, so it cannot get a Driver Link.",
  unavailable: "That could not be done right now. Please try again in a moment.",
} as const;

/** Makes a one-time code for the phone (development only, ADR 0031): for a dispatcher or for a driver. */
export async function createPhoneCodeAction(
  _previous: PhoneCodeState | undefined,
  formData: FormData,
): Promise<PhoneCodeState> {
  void _previous; // the shape useActionState requires
  let request: CodeRequest;
  if (formData.get("role") === "driver") {
    const transportId = formData.get("transportId");
    if (typeof transportId !== "string" || !UUID.test(transportId)) {
      return { message: "Choose the transport the driver is driving." };
    }
    request = { role: "driver", transportId };
  } else {
    request = { role: "dispatcher" };
  }
  const deps = getAuthDeps();
  const sessionId = (await cookies()).get(cookieNames(deps.config.secureCookies).session)?.value;
  const result = await createPhoneCode(sessionId, request, deps);
  if (result.status !== "ok") return { message: MESSAGES[result.status] };
  return {
    code: formatHandoffCode(result.code),
    role: request.role,
    expiresInSeconds: result.expiresInSeconds,
  };
}
