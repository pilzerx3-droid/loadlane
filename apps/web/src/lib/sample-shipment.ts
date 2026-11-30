import { z } from "zod";
import { apiRequest } from "./api-client";
import { loadSession, type AuthDeps } from "./auth-routes";
import { buildTransportInput, suggestedStops } from "./transport-form";

// MOCK: a sample shipment for the guided tour. It is made through the normal API with the signed-in
// person's own permissions, every name starts with "[Sample]" and it has no position and no estimate.

export const SAMPLE_PREFIX = "[Sample] ";

const idSchema = z.looseObject({ id: z.string() });
const listSchema = z.looseObject({ page: z.looseObject({ total: z.number() }) });

export type SampleShipmentResult =
  | { status: "created"; transportId: string }
  | { status: "not_empty" | "forbidden" | "signed_out" | "unavailable" };

const SAMPLE_LOCATIONS = [
  {
    name: "Chicago warehouse",
    city: "Chicago",
    state: "IL",
    postalCode: "60607",
    tz: "America/Chicago",
  },
  {
    name: "Dallas customer dock",
    city: "Dallas",
    state: "TX",
    postalCode: "75207",
    tz: "America/Chicago",
  },
] as const;

/**
 * Creates one customer, one carrier, two locations and a transport between them, so the tour has
 * something real to look at. It only runs in an organization that has no customers yet.
 */
export async function createSampleShipment(
  sessionId: string | undefined,
  deps: AuthDeps,
  fetchFn: typeof fetch = fetch,
  now: Date = new Date(),
): Promise<SampleShipmentResult> {
  const session = await loadSession(sessionId, deps);
  if (!sessionId || !session) return { status: "signed_out" };
  const organizationId = session.activeOrganizationId;
  if (!organizationId) return { status: "forbidden" };
  const base = {
    apiUrl: deps.config.apiUrl,
    accessToken: session.accessToken,
    organizationId,
    fetchFn,
  };

  const existing = await apiRequest({ ...base, path: "/v1/customers?limit=1", schema: listSchema });
  if (!existing.ok) return { status: existing.status === 403 ? "forbidden" : "unavailable" };
  if (existing.data.page.total > 0) return { status: "not_empty" };

  const make = async (path: string, json: unknown) => {
    const result = await apiRequest({ ...base, path, json, schema: idSchema });
    return result.ok ? result.data.id : undefined;
  };
  const customerId = await make("/v1/customers", {
    name: `${SAMPLE_PREFIX}Acme Foods`,
    contactName: "Sample Contact",
    notes: "Created by the guided tour. You can archive it at any time.",
  });
  const carrierId = await make("/v1/carriers", {
    name: `${SAMPLE_PREFIX}Blue Line Freight`,
    notes: "Created by the guided tour. You can archive it at any time.",
  });
  const locationIds: string[] = [];
  for (const place of SAMPLE_LOCATIONS) {
    const id = await make("/v1/locations", {
      name: `${SAMPLE_PREFIX}${place.name}`,
      addressLine1: "100 Sample Road",
      city: place.city,
      state: place.state,
      postalCode: place.postalCode,
      timezone: place.tz,
    });
    if (id) locationIds.push(id);
  }
  const [pickupPlace, deliveryPlace] = locationIds;
  if (!customerId || !carrierId || !pickupPlace || !deliveryPlace) {
    deps.log("The sample shipment could not be created: a master record was refused");
    return { status: "unavailable" };
  }

  const [pickup, delivery] = suggestedStops(now);
  const { input } = buildTransportInput(
    {
      customerId,
      carrierId,
      driverId: "",
      customerReference: "SAMPLE-001",
      purchaseOrder: "",
      weightLb: "24000",
      pieces: "12",
      notes: `${SAMPLE_PREFIX}shipment from the guided tour`,
      quoteId: "",
      equipment: "",
      transportMode: "",
      freightCode: "DVIL02",
      stops: [
        { ...pickup, locationId: pickupPlace },
        { ...delivery, locationId: deliveryPlace },
      ],
    },
    { [pickupPlace]: "America/Chicago", [deliveryPlace]: "America/Chicago" },
  );
  const transportId = await make("/v1/transports", input);
  if (!transportId) return { status: "unavailable" };
  for (const status of ["planned", "assigned"]) {
    await apiRequest({
      ...base,
      path: `/v1/transports/${transportId}/status`,
      json: { status },
      schema: z.looseObject({}),
    });
  }
  return { status: "created", transportId };
}
