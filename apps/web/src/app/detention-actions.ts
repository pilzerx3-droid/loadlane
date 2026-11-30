"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { apiRequest } from "../lib/api-client";
import { loadSession } from "../lib/auth-routes";
import { cookieNames } from "../lib/cookies";
import { getAuthDeps } from "../lib/deps";

// Server actions of Loadlane Detention. The API checks the permission and the module switch again on
// every call; a problem comes back to the page as `?problem=<code>`.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const anything = z.looseObject({});

async function call(
  path: string,
  json: unknown,
  method: "POST" | "PUT" | "PATCH" | "DELETE" = "POST",
): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; code: string }> {
  const deps = getAuthDeps();
  const sessionId = (await cookies()).get(cookieNames(deps.config.secureCookies).session)?.value;
  const session = await loadSession(sessionId, deps);
  if (!session) redirect("/");
  if (!session.activeOrganizationId) redirect("/onboarding");
  const result = await apiRequest({
    apiUrl: deps.config.apiUrl,
    accessToken: session.accessToken,
    organizationId: session.activeOrganizationId,
    path,
    schema: anything,
    method,
    ...(json === undefined ? {} : { json }),
  });
  return result.ok ? { ok: true, data: result.data } : { ok: false, code: result.code };
}

function text(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

function back(path: string, code?: string): never {
  redirect(code ? `${path}?problem=${encodeURIComponent(code)}` : path);
}

/** A dispatcher records or corrects an event of a stop. */
export async function recordEventAction(stopId: string, formData: FormData): Promise<void> {
  if (!UUID.test(stopId)) redirect("/detention/board");
  const path = `/detention/stops/${stopId}`;
  const type = text(formData, "type");
  const local = text(formData, "occurredAt");
  const zone = text(formData, "timeZone");
  const { localTimeToIso } = await import("@loadlane/shared");
  const occurredAt = zone ? localTimeToIso(local, zone) : undefined;
  if (!occurredAt) back(path, "invalid_time");
  const note = text(formData, "note");
  const result = await call(`/v1/detention/stops/${stopId}/events`, {
    type,
    occurredAt,
    ...(note ? { note } : {}),
  });
  back(path, result.ok ? undefined : result.code);
}

export async function createClaimAction(stopId: string): Promise<void> {
  if (!UUID.test(stopId)) redirect("/detention/board");
  const result = await call("/v1/detention/claims", { stopId });
  if (result.ok && typeof result.data["id"] === "string")
    redirect(`/detention/claims/${result.data["id"]}`);
  back(`/detention/stops/${stopId}`, result.ok ? "unavailable" : result.code);
}

export async function claimStatusAction(claimId: string, formData: FormData): Promise<void> {
  if (!UUID.test(claimId)) redirect("/detention/claims");
  const note = text(formData, "note");
  const result = await call(`/v1/detention/claims/${claimId}/status`, {
    status: text(formData, "status"),
    ...(note ? { note } : {}),
  });
  back(`/detention/claims/${claimId}`, result.ok ? undefined : result.code);
}

export async function sendClaimAction(claimId: string, formData: FormData): Promise<void> {
  if (!UUID.test(claimId)) redirect("/detention/claims");
  const recipient = text(formData, "recipient");
  const result = await call(`/v1/detention/claims/${claimId}/send`, recipient ? { recipient } : {});
  back(`/detention/claims/${claimId}`, result.ok ? undefined : result.code);
}

export async function saveTermsAction(formData: FormData): Promise<void> {
  const location = text(formData, "locationId");
  const billing = text(formData, "billingEmail");
  const hours = Number(text(formData, "freeTimeHours"));
  const rate = Number(text(formData, "hourlyRate").replaceAll(",", ""));
  if (!Number.isFinite(hours) || !Number.isFinite(rate))
    back("/detention/settings", "invalid_number");
  const result = await call(
    "/v1/detention/terms",
    {
      customerId: text(formData, "customerId"),
      locationId: location === "" ? null : location,
      freeTimeMinutes: Math.round(hours * 60),
      hourlyRateCents: Math.round(rate * 100),
      billingIncrementMinutes: Number(text(formData, "billingIncrementMinutes")),
      rounding: text(formData, "rounding"),
      lateArrivalRule: text(formData, "lateArrivalRule"),
      appointmentAnchor: text(formData, "appointmentAnchor"),
      billingEmail: billing === "" ? null : billing,
    },
    "PUT",
  );
  back("/detention/settings", result.ok ? undefined : result.code);
}

export async function deleteTermsAction(id: string): Promise<void> {
  if (!UUID.test(id)) redirect("/detention/settings");
  const result = await call(`/v1/detention/terms/${id}`, undefined, "DELETE");
  back("/detention/settings", result.ok ? undefined : result.code);
}

/** The automation switch (ADR 0027): a checkbox in a form, so "on" is present and "off" is absent. */
export async function saveAutomationAction(formData: FormData): Promise<void> {
  const result = await call(
    "/v1/automation",
    { autoDetentionClaims: formData.get("autoDetentionClaims") === "on" },
    "PUT",
  );
  back("/detention/settings", result.ok ? undefined : result.code);
}

/** Registers a truck so positions from its unit are accepted (ADR 0029). */
export async function addVehicleAction(formData: FormData): Promise<void> {
  const result = await call("/v1/detention/vehicles", {
    name: text(formData, "name"),
    provider: text(formData, "provider").toLowerCase(),
    externalId: text(formData, "externalId"),
  });
  back("/detention/settings", result.ok ? undefined : result.code);
}

/** Connects or changes the Samsara account Loadlane reads positions from (ADR 0029, stage 2). */
export async function saveTelematicsAction(formData: FormData): Promise<void> {
  const token = text(formData, "token");
  const result = await call(
    "/v1/detention/telematics",
    {
      region: text(formData, "region"),
      ...(token ? { token } : {}),
      enabled: formData.get("enabled") === "on",
    },
    "PUT",
  );
  back("/detention/settings", result.ok ? undefined : result.code);
}

/** Reads the provider right now; the card then shows the time and any error. */
export async function pollTelematicsAction(): Promise<void> {
  const result = await call("/v1/detention/telematics/poll", {});
  back("/detention/settings", result.ok ? undefined : result.code);
}

/** Says which truck carries a transport. */
export async function assignVehicleAction(
  transportId: string,
  stopId: string,
  formData: FormData,
): Promise<void> {
  if (!UUID.test(transportId) || !UUID.test(stopId)) redirect("/detention/board");
  const vehicleId = text(formData, "vehicleId");
  const path = `/detention/stops/${stopId}`;
  if (!UUID.test(vehicleId)) back(path, "invalid");
  const result = await call(
    `/v1/detention/transports/${transportId}/vehicle`,
    { vehicleId },
    "PUT",
  );
  back(path, result.ok ? undefined : result.code);
}

export async function addDriverAction(formData: FormData): Promise<void> {
  const phone = text(formData, "phone");
  const result = await call("/v1/detention/drivers", {
    name: text(formData, "name"),
    ...(phone ? { phone } : {}),
  });
  back("/detention/settings", result.ok ? undefined : result.code);
}

export async function archiveDriverAction(id: string, archived: boolean): Promise<void> {
  if (!UUID.test(id)) redirect("/detention/settings");
  const result = await call(`/v1/detention/drivers/${id}`, { archived }, "PATCH");
  back("/detention/settings", result.ok ? undefined : result.code);
}

export async function saveFacilityAction(id: string, formData: FormData): Promise<void> {
  if (!UUID.test(id)) redirect("/detention/settings");
  const radius = text(formData, "geofenceRadiusM");
  const hours = text(formData, "freeTimeHours");
  const result = await call(
    `/v1/detention/facilities/${id}`,
    {
      geofenceRadiusM: radius === "" ? null : Number(radius),
      detentionFreeTimeMinutes: hours === "" ? null : Math.round(Number(hours) * 60),
    },
    "PATCH",
  );
  back("/detention/settings", result.ok ? undefined : result.code);
}
