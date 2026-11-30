"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { apiRequest } from "../lib/api-client";
import { loadSession } from "../lib/auth-routes";
import { cookieNames } from "../lib/cookies";
import { getAuthDeps } from "../lib/deps";
import type { ReplyState } from "../lib/spot-reply";
import { replyDraftSchema } from "../lib/spot-reply";

// Reading a carrier's reply with AI (ADR 0027). The API answers with a draft; entering the bid is the
// existing "Enter a bid" action, so a person always confirms the price.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MESSAGES: Record<string, string> = {
  ai_not_configured:
    "Reading replies with AI is not set up on this server yet. Enter the bid by hand below.",
  ai_unavailable: "The AI service is not reachable right now. Enter the bid by hand.",
  ai_bad_answer: "The AI gave no usable answer. Enter the bid by hand.",
  tender_not_open: "This offer is no longer open for bids.",
  validation_failed: "Paste the carrier's reply (5 to 10,000 characters).",
  forbidden: "Your roles do not allow entering bids.",
};

export async function readReplyAction(
  tenderId: string,
  _previous: ReplyState | undefined,
  formData: FormData,
): Promise<ReplyState> {
  void _previous; // the shape useActionState requires
  if (!UUID.test(tenderId)) redirect("/spot");
  const value = formData.get("text");
  const text = typeof value === "string" ? value.trim() : "";
  const deps = getAuthDeps();
  const sessionId = (await cookies()).get(cookieNames(deps.config.secureCookies).session)?.value;
  const session = await loadSession(sessionId, deps);
  if (!session) redirect("/");
  if (!session.activeOrganizationId) redirect("/onboarding");
  const result = await apiRequest({
    apiUrl: deps.config.apiUrl,
    accessToken: session.accessToken,
    organizationId: session.activeOrganizationId,
    path: `/v1/spot-tenders/${tenderId}/read-reply`,
    json: { text },
    schema: replyDraftSchema,
  });
  if (!result.ok) {
    return {
      text,
      message: MESSAGES[result.code] ?? "The reply could not be read right now. Please try again.",
    };
  }
  return { text, draft: result.data };
}
