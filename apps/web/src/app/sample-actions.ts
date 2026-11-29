"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cookieNames } from "../lib/cookies";
import { getAuthDeps } from "../lib/deps";
import { createSampleShipment } from "../lib/sample-shipment";

// Server action for the guided tour: creates the sample shipment, then opens it.

export async function createSampleShipmentAction(): Promise<void> {
  const deps = getAuthDeps();
  const sessionId = (await cookies()).get(cookieNames(deps.config.secureCookies).session)?.value;
  const result = await createSampleShipment(sessionId, deps);
  if (result.status === "signed_out") redirect("/");
  if (result.status === "created") redirect(`/transports/${result.transportId}`);
  redirect(`/?sample=${result.status}`);
}
