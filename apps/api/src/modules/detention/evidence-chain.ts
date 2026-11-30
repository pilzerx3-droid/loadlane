import { createHash } from "node:crypto";
import {
  EVIDENCE_LABELS,
  assessEvidence,
  type EvidenceLevel,
  type StopEventSource,
  type StopEventType,
  type TrailPoint,
} from "@loadlane/shared";
import type pg from "pg";
import type { StopContext, StoredStopEvent } from "./detention-core.ts";

// Tamper evidence and evidence grading for stop events (ADR 0028).
//
// Every new stop event stores a SHA-256 over its own content and the hash of the stop's previous event.
// The application role cannot update or delete events; if someone with database access still changes
// or removes one, the chain no longer verifies. This shows that stored data was altered afterwards. It
// does not prove that what a phone reported was true: that is what the evidence grade is for.

type Row = Record<string, unknown>;

export interface SealedFields {
  organizationId: string;
  stopId: string;
  type: StopEventType;
  source: StopEventSource;
  occurredAt: Date;
  recordedAt: Date;
  latitude: number | null;
  longitude: number | null;
  accuracyM: number | null;
  driverLinkId: string | null;
  recordedByUserId: string | null;
  note: string | null;
}

/** Accuracy is stored as a 4-byte float; rounding first keeps what is hashed identical to what is read back. */
export function roundAccuracy(value: number | null | undefined): number | null {
  return value === null || value === undefined ? null : Math.round(value * 10) / 10;
}

export function computeEventHash(fields: SealedFields, previousHash: string | null): string {
  const canonical = JSON.stringify([
    "loadlane-stop-event-v1",
    fields.organizationId,
    fields.stopId,
    fields.type,
    fields.source,
    fields.occurredAt.toISOString(),
    fields.recordedAt.toISOString(),
    fields.latitude,
    fields.longitude,
    fields.accuracyM,
    fields.driverLinkId,
    fields.recordedByUserId,
    fields.note,
    previousHash,
  ]);
  return createHash("sha256").update(canonical).digest("hex");
}

/**
 * Stores one event as the next link of the stop's chain. Events of one stop are serialized with an
 * advisory lock, and the server time of an event is always later than the one before it.
 */
export async function appendStopEvent(
  client: pg.PoolClient,
  input: Omit<SealedFields, "recordedAt"> & { now?: Date },
): Promise<string> {
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
    `stop_event:${input.stopId}`,
  ]);
  const last = await client.query<{ event_hash: string | null; recorded_at: Date }>(
    `SELECT event_hash, recorded_at FROM stop_event WHERE stop_id = $1
     ORDER BY recorded_at DESC, id DESC LIMIT 1`,
    [input.stopId],
  );
  const previous = last.rows[0];
  let recordedAt = input.now ?? new Date();
  if (previous && recordedAt.getTime() <= previous.recorded_at.getTime()) {
    recordedAt = new Date(previous.recorded_at.getTime() + 1);
  }
  const fields: SealedFields = {
    ...input,
    accuracyM: roundAccuracy(input.accuracyM),
    recordedAt,
  };
  const previousHash = previous?.event_hash ?? null;
  const eventHash = computeEventHash(fields, previousHash);
  const inserted = await client.query<{ id: string }>(
    `INSERT INTO stop_event (organization_id, stop_id, type, source, occurred_at, recorded_at, latitude,
            longitude, accuracy_m, driver_link_id, recorded_by_user_id, note, event_hash, previous_hash)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING id`,
    [
      fields.organizationId,
      fields.stopId,
      fields.type,
      fields.source,
      fields.occurredAt,
      fields.recordedAt,
      fields.latitude,
      fields.longitude,
      fields.accuracyM,
      fields.driverLinkId,
      fields.recordedByUserId,
      fields.note,
      eventHash,
      previousHash,
    ],
  );
  return inserted.rows[0]?.id as string;
}

export type ChainStatus = "none" | "intact" | "broken";

export interface ChainReport {
  status: ChainStatus;
  /** Events sealed in the chain. */
  sealed: number;
  /** Older events from before the chain existed; they cannot be verified. */
  unsealed: number;
  /** The last hash. A customer can compare it with the one printed on a claim. */
  head: string | null;
  problem: string | null;
}

/** Re-computes the chain of one stop from the stored rows. */
export async function verifyChain(client: pg.PoolClient, stopId: string): Promise<ChainReport> {
  const result = await client.query<Row>(
    `SELECT organization_id, stop_id, type, source, occurred_at, recorded_at, latitude, longitude,
            accuracy_m, driver_link_id, recorded_by_user_id, note, event_hash, previous_hash
     FROM stop_event WHERE stop_id = $1 ORDER BY recorded_at, id`,
    [stopId],
  );
  let unsealed = 0;
  let sealed = 0;
  let head: string | null = null;
  let started = false;
  for (const row of result.rows) {
    const storedHash = row["event_hash"] as string | null;
    if (storedHash === null) {
      if (started) {
        return {
          status: "broken",
          sealed,
          unsealed,
          head,
          problem: "An event without a seal was stored after the chain began.",
        };
      }
      unsealed += 1;
      continue;
    }
    started = true;
    if ((row["previous_hash"] as string | null) !== head) {
      return {
        status: "broken",
        sealed,
        unsealed,
        head,
        problem: "An event is missing or out of order: the chain does not link up.",
      };
    }
    const expected = computeEventHash(
      {
        organizationId: row["organization_id"] as string,
        stopId: row["stop_id"] as string,
        type: row["type"] as StopEventType,
        source: row["source"] as StopEventSource,
        occurredAt: row["occurred_at"] as Date,
        recordedAt: row["recorded_at"] as Date,
        latitude: (row["latitude"] as number | null) ?? null,
        longitude: (row["longitude"] as number | null) ?? null,
        accuracyM: (row["accuracy_m"] as number | null) ?? null,
        driverLinkId: (row["driver_link_id"] as string | null) ?? null,
        recordedByUserId: (row["recorded_by_user_id"] as string | null) ?? null,
        note: (row["note"] as string | null) ?? null,
      },
      head,
    );
    if (expected !== storedHash) {
      return {
        status: "broken",
        sealed,
        unsealed,
        head,
        problem: "The content of a stored event no longer matches its seal.",
      };
    }
    head = storedHash;
    sealed += 1;
  }
  return {
    status: sealed === 0 ? "none" : "intact",
    sealed,
    unsealed,
    head,
    problem: null,
  };
}

export interface EventEvidence {
  type: StopEventType;
  source: StopEventSource;
  occurredAt: string;
  level: EvidenceLevel;
  label: string;
  reportDelaySeconds: number;
  reasons: string[];
}

/** Positions the server received for this transport around the events of a stop. */
export async function loadTrail(client: pg.PoolClient, item: StopContext): Promise<TrailPoint[]> {
  if (item.events.length === 0) return [];
  const times = item.events.map((event) => new Date(event.occurredAt).getTime());
  const from = new Date(Math.min(...times) - 20 * 60_000);
  const to = new Date(Math.max(...times) + 20 * 60_000);
  const rows = await client.query<Row>(
    `SELECT latitude, longitude, accuracy_m, recorded_at, received_at FROM position_event
     WHERE transport_id = $1 AND recorded_at BETWEEN $2 AND $3 ORDER BY recorded_at LIMIT 500`,
    [item.transport.id, from, to],
  );
  const phone: TrailPoint[] = rows.rows.map((row) => ({
    origin: "driver_phone",
    latitude: row["latitude"] as number,
    longitude: row["longitude"] as number,
    accuracyM: (row["accuracy_m"] as number | null) ?? null,
    recordedAt: (row["recorded_at"] as Date).toISOString(),
    receivedAt: (row["received_at"] as Date).toISOString(),
  }));
  // Readings from the truck's own unit, when a truck was named for this transport (ADR 0029).
  const truck = await client.query<Row>(
    `SELECT p.latitude, p.longitude, p.accuracy_m, p.recorded_at, p.received_at,
            (p.connection_id IS NOT NULL) AS from_provider
     FROM transport_vehicle tv JOIN telematics_position p ON p.vehicle_id = tv.vehicle_id
     WHERE tv.transport_id = $1 AND p.recorded_at BETWEEN $2 AND $3
     ORDER BY p.recorded_at LIMIT 500`,
    [item.transport.id, from, to],
  );
  return [
    ...phone,
    ...truck.rows.map((row): TrailPoint => ({
      origin: row["from_provider"] === true ? "provider_telematics" : "carrier_telematics",
      latitude: row["latitude"] as number,
      longitude: row["longitude"] as number,
      accuracyM: (row["accuracy_m"] as number | null) ?? null,
      recordedAt: (row["recorded_at"] as Date).toISOString(),
      receivedAt: (row["received_at"] as Date).toISOString(),
    })),
  ];
}

export function gradeEvents(
  events: readonly StoredStopEvent[],
  facility: StopContext["facility"],
  trail: readonly TrailPoint[],
): EventEvidence[] {
  const fence =
    facility.latitude !== null && facility.longitude !== null && facility.geofenceRadiusM !== null
      ? {
          latitude: facility.latitude,
          longitude: facility.longitude,
          radiusM: facility.geofenceRadiusM,
        }
      : null;
  return events.map((event) => {
    const assessment = assessEvidence(
      {
        type: event.type,
        source: event.source,
        occurredAt: event.occurredAt,
        recordedAt: event.recordedAt,
        latitude: event.latitude,
        longitude: event.longitude,
        accuracyM: event.accuracyM,
      },
      fence,
      trail,
    );
    return {
      type: event.type,
      source: event.source,
      occurredAt: event.occurredAt,
      level: assessment.level,
      label: EVIDENCE_LABELS[assessment.level],
      reportDelaySeconds: assessment.reportDelaySeconds,
      reasons: assessment.reasons,
    };
  });
}
