"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { apiRequest } from "../lib/api-client";
import { loadSession } from "../lib/auth-routes";
import { cookieNames } from "../lib/cookies";
import { getAuthDeps } from "../lib/deps";
import { draftSchema, type IntakeDraft, type IntakeState } from "../lib/intake-draft";

// "Create from text" (ADR 0027). The API reads the text (with AI, or by plain rules when no AI key is
// set up) and returns a draft. When the text holds everything, pressing the one button creates the
// transport; otherwise the draft is shown so a person can complete it. The API validates the final
// transport again.

const MESSAGES: Record<string, string> = {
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

type Session = Awaited<ReturnType<typeof session>>;

async function read(text: string, s: Session) {
  return apiRequest({
    apiUrl: s.deps.config.apiUrl,
    accessToken: s.loaded.accessToken,
    organizationId: s.organizationId,
    path: "/v1/intake/transport",
    json: { text },
    schema: draftSchema,
  });
}

/** Creates the transport from a complete draft. Returns the new id, or undefined when the API refused. */
async function createTransport(draft: IntakeDraft, s: Session): Promise<string | undefined> {
  if (!draft.complete || !draft.customerId) return undefined;
  const result = await apiRequest({
    apiUrl: s.deps.config.apiUrl,
    accessToken: s.loaded.accessToken,
    organizationId: s.organizationId,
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
  return result.ok ? result.data.id : undefined;
}

/**
 * The one button: reads the pasted text and, when it holds everything (customer, places, times),
 * creates the transport right away and opens it. When something is missing, the draft comes back
 * so a person can complete it. Nothing is created from an incomplete draft.
 */
export async function readAndCreateAction(
  _previous: IntakeState | undefined,
  formData: FormData,
): Promise<IntakeState> {
  void _previous; // the shape useActionState requires
  const value = formData.get("text");
  const text = typeof value === "string" ? value.trim() : "";
  const s = await session();
  const result = await read(text, s);
  if (!result.ok) {
    return {
      text,
      message: MESSAGES[result.code] ?? "The text could not be read right now. Please try again.",
    };
  }
  if (result.data.complete) {
    const id = await createTransport(result.data, s);
    if (id) redirect(`/transports/${id}?problem=created_from_text`);
    return {
      text,
      draft: result.data,
      message: "The transport could not be created. Check the draft or create it by hand.",
    };
  }
  return { text, draft: result.data };
}

/** Creates the transport from a draft that a person has checked and completed. */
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
    return { message: "Some details are still missing. Fill them in, or create it by hand." };
  }
  const id = await createTransport(draft, await session());
  if (id) redirect(`/transports/${id}?problem=created_from_text`);
  return {
    draft,
    message: "The transport could not be created. Check the details or create it by hand.",
  };
}
