"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { apiRequest } from "../lib/api-client";
import { loadSession } from "../lib/auth-routes";
import { cookieNames } from "../lib/cookies";
import { getAuthDeps } from "../lib/deps";
import { draftSchema, type IntakeDraft, type IntakeState } from "../lib/intake-draft";

// "Create from text" (ADR 0027). The API reads the text with AI and returns a draft; nothing is saved
// until a person looks at the draft and presses Create. The API validates the final transport again.

const MESSAGES: Record<string, string> = {
  ai_not_configured:
    "Reading text with AI is not set up on this server yet. Create the transport by hand, or ask the administrator to add the AI key.",
  ai_unavailable:
    "The AI service is not reachable right now. Try again, or create the transport by hand.",
  ai_bad_answer: "The AI gave no usable answer. Try again, or create the transport by hand.",
  forbidden: "Your roles do not allow creating transports.",
  validation_failed:
    "The text is too short or too long. Paste the whole order text (20 to 20,000 characters).",
};

async function session() {
  const deps = getAuthDeps();
  const sessionId = (await cookies()).get(cookieNames(deps.config.secureCookies).session)?.value;
  const loaded = await loadSession(sessionId, deps);
  if (!loaded) redirect("/");
  if (!loaded.activeOrganizationId) redirect("/onboarding");
  return { deps, loaded, organizationId: loaded.activeOrganizationId };
}

export async function readOrderAction(
  _previous: IntakeState | undefined,
  formData: FormData,
): Promise<IntakeState> {
  void _previous; // the shape useActionState requires
  const value = formData.get("text");
  const text = typeof value === "string" ? value.trim() : "";
  const { deps, loaded, organizationId } = await session();
  const result = await apiRequest({
    apiUrl: deps.config.apiUrl,
    accessToken: loaded.accessToken,
    organizationId,
    path: "/v1/intake/transport",
    json: { text },
    schema: draftSchema,
  });
  if (!result.ok) {
    return {
      text,
      message: MESSAGES[result.code] ?? "The text could not be read right now. Please try again.",
    };
  }
  return { text, draft: result.data };
}

export async function createFromDraftAction(
  _previous: IntakeState | undefined,
  formData: FormData,
): Promise<IntakeState> {
  void _previous;
  const raw = formData.get("draft");
  let draft: IntakeDraft | undefined;
  try {
    const parsed = draftSchema.safeParse(JSON.parse(typeof raw === "string" ? raw : ""));
    draft = parsed.success ? parsed.data : undefined;
  } catch {
    draft = undefined;
  }
  if (!draft || !draft.complete || !draft.customerId) {
    return { message: "The draft is not complete. Create the transport by hand." };
  }
  const { deps, loaded, organizationId } = await session();
  const result = await apiRequest({
    apiUrl: deps.config.apiUrl,
    accessToken: loaded.accessToken,
    organizationId,
    path: "/v1/transports",
    json: {
      customerId: draft.customerId,
      ...(draft.customerReference ? { customerReference: draft.customerReference } : {}),
      ...(draft.purchaseOrder ? { purchaseOrder: draft.purchaseOrder } : {}),
      ...(draft.weightLb ? { weightLb: draft.weightLb } : {}),
      ...(draft.pieces ? { pieces: draft.pieces } : {}),
      ...(draft.notes ? { notes: draft.notes } : {}),
      ...(draft.equipment ? { equipment: draft.equipment } : {}),
      ...(draft.transportMode ? { transportMode: draft.transportMode } : {}),
      ...(draft.freightCode ? { freightCode: draft.freightCode } : {}),
      stops: draft.stops.map((stop) => ({
        type: stop.type,
        locationId: stop.locationId,
        windowStart: stop.windowStart,
        windowEnd: stop.windowEnd,
        ...(stop.reference ? { reference: stop.reference } : {}),
        ...(stop.notes ? { notes: stop.notes } : {}),
      })),
    },
    schema: z.looseObject({ id: z.string() }),
  });
  if (result.ok) redirect(`/transports/${result.data.id}`);
  return {
    draft,
    message: "The transport could not be created. Check the draft or create it by hand.",
  };
}
