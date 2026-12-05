import { localTimeToIso } from "@loadlane/shared";

export interface StopValues {
  type: "pickup" | "delivery";
  locationId: string;
  /** Local date and time at the location, as a datetime-local field holds it. */
  start: string;
  end: string;
  reference: string;
}

export interface TransportFormValues {
  customerId: string;
  carrierId: string;
  /** The driver, when known; empty otherwise. */
  driverId: string;
  customerReference: string;
  purchaseOrder: string;
  weightLb: string;
  pieces: string;
  notes: string;
  /** Set when the transport is made from an accepted quote (a hidden field of the form). */
  quoteId: string;
  /** Kind of vehicle or container; empty when not set (ADR 0025). */
  equipment: string;
  transportMode: string;
  /** For example ITTX02. Fills equipment and mode. */
  freightCode: string;
  stops: StopValues[];
}

export function emptyStop(type: StopValues["type"]): StopValues {
  return { type, locationId: "", start: "", end: "", reference: "" };
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/** A datetime-local value (`2030-01-02T08:00`) for a date, read in UTC fields so it is stable anywhere. */
function localInput(date: Date): string {
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}T${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;
}

/** Adds hours to a datetime-local value. Returns "" when the value is not a valid one. */
export function addHoursLocal(value: string, hours: number): string {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return "";
  const date = new Date(`${value}:00Z`);
  if (Number.isNaN(date.getTime())) return "";
  date.setUTCHours(date.getUTCHours() + hours);
  return localInput(date);
}

/**
 * Suggested windows for a new transport: pickup tomorrow 8:00 to 10:00, delivery the day after 8:00
 * to 12:00, in the time of the location. They are only a starting point that the person edits.
 */
export function suggestedStops(now: Date): [StopValues, StopValues] {
  const day = (offset: number) => {
    const date = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + offset),
    );
    return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
  };
  return [
    { ...emptyStop("pickup"), start: `${day(1)}T08:00`, end: `${day(1)}T10:00` },
    { ...emptyStop("delivery"), start: `${day(2)}T08:00`, end: `${day(2)}T12:00` },
  ];
}

/** The carrier most recently used for each customer, from transports sorted newest first. */
export function carrierByCustomer(
  items: readonly { customer: { id: string }; carrier: { id: string } | null }[],
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const item of items) {
    if (item.carrier && result[item.customer.id] === undefined)
      result[item.customer.id] = item.carrier.id;
  }
  return result;
}

export function emptyTransportForm(now: Date = new Date()): TransportFormValues {
  return {
    customerId: "",
    carrierId: "",
    driverId: "",
    customerReference: "",
    purchaseOrder: "",
    weightLb: "",
    pieces: "",
    notes: "",
    quoteId: "",
    equipment: "",
    transportMode: "",
    freightCode: "",
    stops: suggestedStops(now),
  };
}

function text(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

const MAX_STOPS = 20;

/** Reads the transport form. Stop rows are named `stops.0.locationId`, `stops.1.start` and so on. */
export function parseTransportForm(formData: FormData): TransportFormValues {
  const stops: StopValues[] = [];
  for (let index = 0; index < MAX_STOPS; index++) {
    const prefix = `stops.${index}.`;
    if (!formData.has(`${prefix}locationId`)) break;
    stops.push({
      type: text(formData, `${prefix}type`) === "delivery" ? "delivery" : "pickup",
      locationId: text(formData, `${prefix}locationId`),
      start: text(formData, `${prefix}start`),
      end: text(formData, `${prefix}end`),
      reference: text(formData, `${prefix}reference`),
    });
  }
  return {
    customerId: text(formData, "customerId"),
    carrierId: text(formData, "carrierId"),
    driverId: text(formData, "driverId"),
    customerReference: text(formData, "customerReference"),
    purchaseOrder: text(formData, "purchaseOrder"),
    weightLb: text(formData, "weightLb"),
    pieces: text(formData, "pieces"),
    notes: text(formData, "notes"),
    quoteId: text(formData, "quoteId"),
    equipment: text(formData, "equipment"),
    transportMode: text(formData, "transportMode"),
    freightCode: text(formData, "freightCode").toUpperCase(),
    stops,
  };
}

export type FormErrors = Record<string, string>;

/**
 * Turns the form into the API's input. Times are read in the time zone of each stop's location
 * (`timezones` maps location id to zone). Problems are returned per field, named like the form fields.
 */
export function buildTransportInput(
  values: TransportFormValues,
  timezones: Readonly<Record<string, string>>,
): { input: Record<string, unknown>; errors: FormErrors } {
  const errors: FormErrors = {};

  if (values.customerId === "") errors["customerId"] = "Choose a customer.";

  let weightLb: number | null = null;
  if (values.weightLb !== "") {
    weightLb = Number(values.weightLb.replaceAll(",", ""));
    if (!Number.isFinite(weightLb) || weightLb <= 0)
      errors["weightLb"] = "Enter a weight in pounds, greater than 0.";
  }
  let pieces: number | null = null;
  if (values.pieces !== "") {
    pieces = Number(values.pieces);
    if (!Number.isInteger(pieces) || pieces <= 0)
      errors["pieces"] = "Enter a whole number, greater than 0.";
  }

  const stops = values.stops.map((stop, index) => {
    const zone = timezones[stop.locationId];
    if (stop.locationId === "" || zone === undefined) {
      errors[`stops.${index}.locationId`] = "Choose a location.";
    }
    const start = zone ? localTimeToIso(stop.start, zone) : undefined;
    const end = zone ? localTimeToIso(stop.end, zone) : undefined;
    if (zone && start === undefined) errors[`stops.${index}.start`] = "Enter a date and time.";
    if (zone && end === undefined) errors[`stops.${index}.end`] = "Enter a date and time.";
    if (start && end && new Date(end) < new Date(start)) {
      errors[`stops.${index}.end`] = "The window cannot end before it starts.";
    }
    return {
      type: stop.type,
      locationId: stop.locationId,
      windowStart: start ?? "",
      windowEnd: end ?? "",
      reference: stop.reference,
    };
  });
  if (values.stops.length < 2) errors["stops"] = "Add at least a pickup and a delivery.";

  return {
    input: {
      customerId: values.customerId,
      carrierId: values.carrierId === "" ? null : values.carrierId,
      driverId: values.driverId === "" ? null : values.driverId,
      customerReference: values.customerReference,
      purchaseOrder: values.purchaseOrder,
      weightLb,
      pieces,
      notes: values.notes,
      equipment: values.equipment === "" ? null : values.equipment,
      transportMode: values.transportMode === "" ? null : values.transportMode,
      freightCode: values.freightCode === "" ? null : values.freightCode,
      ...(values.quoteId === "" ? {} : { quoteId: values.quoteId }),
      stops,
    },
    errors,
  };
}

/** The form field an API error path belongs to: `stops.1.windowEnd` is the `end` field of the second stop. */
export function formFieldFor(apiPath: string): string {
  return apiPath
    .replace(/^stops\.(\d+)\.windowStart$/, "stops.$1.start")
    .replace(/^stops\.(\d+)\.windowEnd$/, "stops.$1.end");
}

/**
 * The form for a copy of an existing transport: who, what and where are kept (customer, carrier, load,
 * freight code, notes, the places and their order); everything that belongs to one shipment is
 * cleared (references, driver, appointment numbers). The windows get the usual suggestion again, so a
 * person always sets the real times.
 */
export function copyOfTransport(
  source: TransportFormValues,
  now: Date = new Date(),
): TransportFormValues {
  const suggested = emptyTransportForm(now).stops;
  return {
    ...source,
    driverId: "",
    customerReference: "",
    purchaseOrder: "",
    quoteId: "",
    stops: source.stops.map((stop, index) => ({
      type: stop.type,
      locationId: stop.locationId,
      start: suggested[Math.min(index, 1)]?.start ?? "",
      end: suggested[Math.min(index, 1)]?.end ?? "",
      reference: "",
    })),
  };
}
