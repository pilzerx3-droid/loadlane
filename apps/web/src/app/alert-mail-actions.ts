"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { saveAlertMail } from "../lib/alert-mail";
import { cookieNames } from "../lib/cookies";
import { getAuthDeps } from "../lib/deps";

// Server action for the alert mail setting. The API checks the permission and the address again.

export interface AlertMailState {
  message?: string;
  saved?: boolean;
}

const MESSAGES = {
  invalid: "Enter a full e-mail address, for example dispatch@example.com.",
  forbidden: "Only administrators can change alert mail.",
  unavailable: "Loadlane could not save this right now. Please try again in a moment.",
} as const;

export async function saveAlertMailAction(
  _previous: AlertMailState | undefined,
  formData: FormData,
): Promise<AlertMailState> {
  void _previous; // the shape useActionState requires
  const value = formData.get("recipient");
  const recipient = typeof value === "string" ? value.trim() : "";
  if (recipient === "") return { message: MESSAGES.invalid };
  const enabled = formData.get("enabled") === "on";
  const deps = getAuthDeps();
  const sessionId = (await cookies()).get(cookieNames(deps.config.secureCookies).session)?.value;
  const result = await saveAlertMail(sessionId, { recipient, enabled }, deps);
  if (result.status === "signed_out") redirect("/");
  if (result.status === "saved") return { saved: true };
  return { message: MESSAGES[result.status] };
}
