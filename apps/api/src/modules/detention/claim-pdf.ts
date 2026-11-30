import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { STOP_EVENT_LABELS, formatInZone, formatUsd } from "@loadlane/shared";
import type { ClaimSnapshot } from "./detention-service.ts";

export interface ClaimPdfPosition {
  latitude: number;
  longitude: number;
  recordedAt: string;
  accuracyM: number | null;
}

export interface ClaimPdfImage {
  filename: string;
  type: "jpg" | "png";
  bytes: Uint8Array;
}

export interface ClaimPdfData {
  issuer: string;
  claimId: string;
  status: string;
  createdAt: string;
  snapshot: ClaimSnapshot;
  /** GPS points near the facility during the stop, frozen into the claim. */
  positions: ClaimPdfPosition[];
  /** Photos and documents of the transport; the ones that are JPEG or PNG are shown. */
  documents: { filename: string; type: string; contentType: string; createdAt: string }[];
  images: ClaimPdfImage[];
}

/** Standard PDF fonts only cover Latin-1; other characters are replaced instead of failing. */
function pdfSafe(text: string): string {
  let out = "";
  for (const character of text.replace(/\r\n?/g, "\n")) {
    const code = character.codePointAt(0) ?? 63;
    out += code >= 32 && code <= 255 && code !== 127 ? character : "?";
  }
  return out;
}

const SOURCE_TEXT: Record<string, string> = {
  geofence: "detected by position",
  driver: "driver tapped",
  dispatcher: "dispatcher entry",
};

const LEFT = 48;
const WIDTH = 612 - 2 * LEFT;
const GREY = rgb(0.4, 0.4, 0.4);
const INK = rgb(0.08, 0.1, 0.13);
const BLUE = rgb(0.12, 0.37, 0.75);

function hoursAndMinutes(minutes: number): string {
  const rounded = Math.round(minutes);
  const hours = Math.floor(rounded / 60);
  const rest = rounded % 60;
  return hours === 0 ? `${rest} min` : rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

/** Latitude and longitude to meters east and north of a center, flat-earth: exact enough at facility scale. */
export function toLocalMeters(
  center: { latitude: number; longitude: number },
  point: { latitude: number; longitude: number },
): { x: number; y: number } {
  const metersPerDegreeLat = 111_320;
  const metersPerDegreeLng = 111_320 * Math.cos((center.latitude * Math.PI) / 180);
  return {
    x: (point.longitude - center.longitude) * metersPerDegreeLng,
    y: (point.latitude - center.latitude) * metersPerDegreeLat,
  };
}

class Writer {
  page!: PDFPage;
  y = 0;
  constructor(
    private readonly pdf: PDFDocument,
    readonly regular: PDFFont,
    readonly bold: PDFFont,
  ) {
    this.newPage();
  }

  newPage(): void {
    this.page = this.pdf.addPage([612, 792]);
    this.y = 744;
  }

  need(height: number): void {
    if (this.y - height < 56) this.newPage();
  }

  text(
    value: string,
    options: { size?: number; bold?: boolean; color?: ReturnType<typeof rgb>; x?: number } = {},
  ): void {
    const size = options.size ?? 10;
    this.need(size + 6);
    this.page.drawText(pdfSafe(value), {
      x: options.x ?? LEFT,
      y: this.y,
      size,
      font: options.bold ? this.bold : this.regular,
      color: options.color ?? INK,
    });
    this.y -= size + 5;
  }

  heading(value: string): void {
    this.y -= 8;
    this.text(value, { size: 12, bold: true, color: BLUE });
    this.page.drawLine({
      start: { x: LEFT, y: this.y + 2 },
      end: { x: LEFT + WIDTH, y: this.y + 2 },
      thickness: 0.5,
      color: rgb(0.8, 0.82, 0.85),
    });
    this.y -= 4;
  }

  row(columns: { text: string; x: number; bold?: boolean }[], size = 9): void {
    this.need(size + 6);
    for (const column of columns) {
      this.page.drawText(pdfSafe(column.text), {
        x: LEFT + column.x,
        y: this.y,
        size,
        font: column.bold ? this.bold : this.regular,
        color: INK,
      });
    }
    this.y -= size + 5;
  }
}

/** Draws the geofence circle and the GPS points on a plain panel. There is no background map. */
function drawMap(writer: Writer, data: ClaimPdfData): void {
  const { facility } = data.snapshot;
  const events = data.snapshot.events.filter(
    (event) => event.latitude !== null && event.longitude !== null,
  );
  const hasCenter = facility.latitude !== null && facility.longitude !== null;
  if (!hasCenter && events.length === 0 && data.positions.length === 0) {
    writer.text("No coordinates were recorded for this stop, so there is no map.", { color: GREY });
    return;
  }
  const center = hasCenter
    ? { latitude: facility.latitude as number, longitude: facility.longitude as number }
    : {
        latitude: (events[0]?.latitude ?? data.positions[0]?.latitude) as number,
        longitude: (events[0]?.longitude ?? data.positions[0]?.longitude) as number,
      };
  const points = [
    ...data.positions.map((point) => ({ ...toLocalMeters(center, point), kind: "gps" as const })),
    ...events.map((event) => ({
      ...toLocalMeters(center, {
        latitude: event.latitude as number,
        longitude: event.longitude as number,
      }),
      kind: "event" as const,
      label: STOP_EVENT_LABELS[event.type],
    })),
  ];
  const radius = facility.geofenceRadiusM ?? 0;
  const extent = Math.max(
    radius * 1.4,
    ...points.map((point) => Math.hypot(point.x, point.y) * 1.15),
    60,
  );
  const size = 200;
  writer.need(size + 24);
  const top = writer.y;
  const cx = LEFT + size / 2;
  const cy = top - size / 2;
  const scale = size / 2 / extent;
  writer.page.drawRectangle({
    x: LEFT,
    y: top - size,
    width: size,
    height: size,
    borderColor: rgb(0.7, 0.72, 0.75),
    borderWidth: 0.6,
    color: rgb(0.97, 0.98, 0.99),
  });
  if (radius > 0) {
    writer.page.drawCircle({
      x: cx,
      y: cy,
      size: radius * scale,
      borderColor: BLUE,
      borderWidth: 1,
      color: rgb(0.85, 0.9, 0.98),
      opacity: 0.6,
    });
  }
  if (hasCenter) writer.page.drawCircle({ x: cx, y: cy, size: 2, color: BLUE });
  for (const point of points) {
    writer.page.drawCircle({
      x: cx + point.x * scale,
      y: cy + point.y * scale,
      size: point.kind === "event" ? 3.5 : 1.6,
      color: point.kind === "event" ? rgb(0.8, 0.25, 0.1) : rgb(0.35, 0.4, 0.45),
    });
  }
  const notes = [
    "Blue circle: geofence" + (radius > 0 ? ` (${radius} m radius)` : " (none set)"),
    "Red dots: recorded events with a position",
    "Grey dots: GPS points during the stop",
    `Panel width: about ${Math.round(extent * 2)} m`,
    "Vector drawing, no background map.",
  ];
  let ty = top - 12;
  for (const note of notes) {
    writer.page.drawText(pdfSafe(note), {
      x: LEFT + size + 14,
      y: ty,
      size: 9,
      font: writer.regular,
      color: GREY,
    });
    ty -= 13;
  }
  writer.y = top - size - 10;
}

export async function renderClaimPdf(data: ClaimPdfData): Promise<Uint8Array> {
  const { snapshot } = data;
  const zone = snapshot.facility.timezone;
  const result = snapshot.result;
  const pdf = await PDFDocument.create({ updateMetadata: false });
  pdf.setTitle(pdfSafe(`Detention claim ${snapshot.transport.reference}`));
  pdf.setProducer("Loadlane");
  pdf.setCreator("Loadlane");
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const writer = new Writer(pdf, regular, bold);

  writer.text(data.issuer, { size: 10, color: GREY });
  writer.text("Detention claim", { size: 22, bold: true });
  writer.text(`Load ${snapshot.transport.reference}  ·  ${snapshot.facility.name}`, { size: 11 });
  writer.text(
    `Prepared ${formatInZone(data.createdAt, zone)}  ·  Claim ${data.claimId.slice(0, 8)}  ·  Status: ${data.status}`,
    { color: GREY },
  );
  if (data.status === "draft") {
    writer.text("DRAFT: not yet sent to the customer.", { bold: true, color: rgb(0.7, 0.3, 0.05) });
  }

  writer.heading("Customer and facility");
  writer.row([
    { text: "Customer", x: 0, bold: true },
    { text: snapshot.customer.name, x: 110 },
  ]);
  writer.row([
    { text: "Facility", x: 0, bold: true },
    {
      text: `${snapshot.facility.name}, ${snapshot.facility.addressLine1}, ${snapshot.facility.city}, ${snapshot.facility.state}`,
      x: 110,
    },
  ]);
  writer.row([
    { text: "Stop", x: 0, bold: true },
    {
      text: `${snapshot.stop.type === "pickup" ? "Pickup" : "Delivery"} (stop ${snapshot.stop.sequence})`,
      x: 110,
    },
  ]);
  writer.row([
    { text: "Appointment", x: 0, bold: true },
    {
      text:
        snapshot.appointment.start === snapshot.appointment.end
          ? formatInZone(snapshot.appointment.start, zone)
          : `${formatInZone(snapshot.appointment.start, zone)} to ${formatInZone(snapshot.appointment.end, zone)}`,
      x: 110,
    },
  ]);
  if (snapshot.driverName)
    writer.row([
      { text: "Driver", x: 0, bold: true },
      { text: snapshot.driverName, x: 110 },
    ]);

  writer.heading("Timeline");
  writer.row([
    { text: "Event", x: 0, bold: true },
    { text: `Time (${zone})`, x: 110, bold: true },
    { text: "Recorded by", x: 290, bold: true },
    { text: "Position", x: 400, bold: true },
  ]);
  const used = new Set(snapshot.usedEvents.map((event) => `${event.type}|${event.occurredAt}`));
  for (const event of snapshot.events) {
    const counted = used.has(`${event.type}|${event.occurredAt}`);
    writer.row([
      {
        text: STOP_EVENT_LABELS[event.type] + (counted ? "" : " (not used)"),
        x: 0,
      },
      { text: formatInZone(event.occurredAt, zone), x: 110 },
      { text: SOURCE_TEXT[event.source] ?? event.source, x: 290 },
      {
        text:
          event.latitude !== null && event.longitude !== null
            ? `${event.latitude.toFixed(5)}, ${event.longitude.toFixed(5)}${event.accuracyM !== null ? ` (±${Math.round(event.accuracyM)} m)` : ""}`
            : "none",
        x: 400,
      },
    ]);
    if (event.note) writer.row([{ text: `Note: ${event.note}`, x: 12 }], 8.5);
  }

  if (snapshot.evidence && snapshot.evidence.length > 0) {
    writer.heading("How well each time is backed up");
    for (const item of snapshot.evidence) {
      writer.row(
        [
          { text: `${STOP_EVENT_LABELS[item.type]}: ${item.label}`, x: 0, bold: true },
          { text: formatInZone(item.occurredAt, zone), x: 160 },
        ],
        9,
      );
      for (const reason of item.reasons) writer.row([{ text: `- ${reason}`, x: 12 }], 8.5);
    }
    const chain = snapshot.chain;
    if (chain) {
      writer.y -= 2;
      writer.row(
        [
          {
            text:
              chain.status === "intact"
                ? `Record seal: intact. ${chain.sealed} event(s) are chained; none was changed after it was stored.`
                : chain.status === "broken"
                  ? `Record seal: BROKEN when this claim was made (${chain.problem ?? "unknown"}). Treat the times with care.`
                  : "Record seal: these events were stored before sealing existed and cannot be verified.",
            x: 0,
            bold: chain.status === "broken",
          },
        ],
        8.5,
      );
      if (chain.head) {
        writer.row([{ text: `Seal fingerprint: ${chain.head.slice(0, 32)}`, x: 0 }], 8);
        writer.row([{ text: `                  ${chain.head.slice(32)}`, x: 0 }], 8);
      }
    }
  }

  writer.heading("How the time was counted");
  const rules = snapshot.rules;
  const calc: [string, string][] = [
    ["Arrived", result.arrivedAt ? formatInZone(result.arrivedAt, zone) : "n/a"],
    [
      "Clock started",
      result.clockStartAt
        ? `${formatInZone(result.clockStartAt, zone)}${result.earlyArrival ? " (the truck was early: the clock waits for the appointment)" : result.lateArrival ? " (the truck arrived after the appointment window: the clock starts at arrival)" : ""}`
        : "n/a",
    ],
    [
      "Free time",
      `${hoursAndMinutes(rules.freeTimeMinutes)}, ending ${result.freeTimeEndsAt ? formatInZone(result.freeTimeEndsAt, zone) : "n/a"}`,
    ],
    ["Departed", result.departedAt ? formatInZone(result.departedAt, zone) : "n/a"],
    ["Time counted", hoursAndMinutes(result.waitedMinutes)],
    ["Beyond free time", hoursAndMinutes(result.detentionMinutes)],
    [
      "Billable time",
      `${hoursAndMinutes(result.billableMinutes)} (${rules.rounding === "up" ? "rounded up" : rules.rounding === "down" ? "rounded down" : "rounded to nearest"} to ${rules.billingIncrementMinutes}-minute steps)`,
    ],
    ["Rate", `${formatUsd(rules.hourlyRateCents)} per hour`],
  ];
  for (const [label, value] of calc)
    writer.row([
      { text: label, x: 0, bold: true },
      { text: value, x: 110 },
    ]);
  writer.y -= 4;
  writer.text(`Amount due: ${formatUsd(result.amountCents)}`, { size: 15, bold: true });
  writer.text(
    `${hoursAndMinutes(result.billableMinutes)} x ${formatUsd(rules.hourlyRateCents)} per hour, rounded to the cent.`,
    { color: GREY },
  );

  // The heading stays with its map: make room for both before writing either.
  writer.need(260);
  writer.heading("Where the truck was");
  drawMap(writer, data);

  if (data.documents.length > 0) {
    writer.heading("Documents on file for this load");
    for (const document of data.documents) {
      writer.row([
        { text: document.filename, x: 0 },
        { text: document.type, x: 260 },
        { text: formatInZone(document.createdAt, zone), x: 340 },
      ]);
    }
  }
  for (const image of data.images) {
    const embedded =
      image.type === "jpg" ? await pdf.embedJpg(image.bytes) : await pdf.embedPng(image.bytes);
    const scaled = embedded.scaleToFit(WIDTH, 300);
    writer.need(scaled.height + 24);
    writer.text(image.filename, { size: 9, color: GREY });
    writer.page.drawImage(embedded, {
      x: LEFT,
      y: writer.y - scaled.height + 8,
      width: scaled.width,
      height: scaled.height,
    });
    writer.y -= scaled.height + 8;
  }

  writer.y -= 6;
  writer.text(
    "This claim states recorded times and the terms used. Positions and times come from the driver's phone or from the dispatcher, as marked in the timeline. The evidence grades say how well the server could back each time up; a phone's position and clock cannot be proven correct. The seal shows that stored events were not changed afterwards.",
    { size: 8, color: GREY },
  );
  return pdf.save();
}
