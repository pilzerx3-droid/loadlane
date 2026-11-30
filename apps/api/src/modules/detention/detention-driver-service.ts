import { ConflictException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { withTenant } from "@loadlane/db";
import {
  geofenceState,
  type DetentionResult,
  type StopEventSource,
  type StopEventType,
} from "@loadlane/shared";
import type pg from "pg";
import { ValidationFailedError } from "../../platform/validation.ts";
import {
  DETENTION_MODULE,
  evaluateStop,
  loadStopContexts,
  type StopContext,
} from "./detention-core.ts";
import { appendStopEvent } from "./evidence-chain.ts";

/** What a Driver Link resolves to. Passed in by the driver-link module; this module never imports it. */
export interface DetentionGrant {
  linkId: string;
  organizationId: string;
  transportId: string;
}

export interface DriverStopView {
  stopId: string;
  sequence: number;
  type: "pickup" | "delivery";
  facility: { name: string; addressLine1: string; city: string; state: string; timezone: string };
  appointmentStart: string;
  appointmentEnd: string;
  /** The circle that counts as "at the facility", or null when the facility has none. */
  geofence: { latitude: number; longitude: number; radiusM: number } | null;
  events: { type: StopEventType; source: StopEventSource; occurredAt: string }[];
  /** The event buttons that make sense next, in order. */
  nextEvents: StopEventType[];
  freeTimeMinutes: number;
  /** Times only, never money: drivers do not see rates. */
  clock: Pick<
    DetentionResult,
    | "status"
    | "arrivedAt"
    | "departedAt"
    | "clockStartAt"
    | "freeTimeEndsAt"
    | "detentionMinutes"
    | "waitedMinutes"
  >;
}

export interface DriverDetentionView {
  /** False when the organization does not use Detention: the driver page then shows nothing. */
  enabled: boolean;
  /** Whether a position may be attached to events and used for the geofence. */
  sharing: boolean;
  stops: DriverStopView[];
}

export interface DriverEventInput {
  stopId: string;
  type: StopEventType;
  source: "driver" | "geofence";
  occurredAt: Date;
  latitude?: number | null | undefined;
  longitude?: number | null | undefined;
  accuracyM?: number | null | undefined;
}

const MIDDLE_EVENTS: readonly StopEventType[] = ["checked_in", "docked", "loaded_unloaded"];
/** Default for how long ago a driver may say something happened; older times go through a dispatcher (ADR 0028). */
export const DEFAULT_DRIVER_MAX_BACKDATE_MS = 30 * 60_000;
const MAX_CLOCK_SKEW_MS = 5 * 60_000;

function nextEvents(types: ReadonlySet<StopEventType>): StopEventType[] {
  if (types.has("departed")) return [];
  if (!types.has("arrived")) return ["arrived"];
  return [...MIDDLE_EVENTS.filter((type) => !types.has(type)), "departed"];
}

/**
 * The driver's side of Detention (ADR 0026): which stop is current, the clock, and the buttons that
 * record arrival, check-in, docking, loading and departure. Everything is limited to the transport of
 * the link. Manual buttons count as much as geofence events; an event only carries a position when
 * the driver agreed to share one.
 */
export class DetentionDriverService {
  constructor(
    private readonly pool: pg.Pool,
    private readonly maxBackdateMs: number = DEFAULT_DRIVER_MAX_BACKDATE_MS,
  ) {}

  private async enabled(client: pg.PoolClient): Promise<boolean> {
    const result = await client.query<{ enabled_modules: string[] }>(
      "SELECT enabled_modules FROM organization WHERE id = current_setting('app.organization_id', true)::uuid",
    );
    return result.rows[0]?.enabled_modules.includes(DETENTION_MODULE) === true;
  }

  private async sharing(client: pg.PoolClient, linkId: string): Promise<boolean> {
    const result = await client.query(
      "SELECT 1 FROM driver_consent WHERE driver_link_id = $1 AND withdrawn_at IS NULL LIMIT 1",
      [linkId],
    );
    return (result.rowCount ?? 0) > 0;
  }

  async view(grant: DetentionGrant, now = new Date()): Promise<DriverDetentionView> {
    return withTenant(this.pool, { organizationId: grant.organizationId }, ({ client }) =>
      this.build(client, grant, now),
    );
  }

  private async build(
    client: pg.PoolClient,
    grant: DetentionGrant,
    now: Date,
  ): Promise<DriverDetentionView> {
    if (!(await this.enabled(client))) return { enabled: false, sharing: false, stops: [] };
    const ids = await client.query<{ id: string }>(
      "SELECT id FROM stop WHERE transport_id = $1 ORDER BY sequence",
      [grant.transportId],
    );
    const contexts = await loadStopContexts(
      client,
      ids.rows.map((row) => row.id),
    );
    contexts.sort((a, b) => a.sequence - b.sequence);
    return {
      enabled: true,
      sharing: await this.sharing(client, grant.linkId),
      stops: contexts.map((item) => this.stopView(item, now)),
    };
  }

  private stopView(item: StopContext, now: Date): DriverStopView {
    const result = evaluateStop(item, now);
    const types = new Set(item.events.map((event) => event.type));
    const fence = item.facility;
    return {
      stopId: item.stopId,
      sequence: item.sequence,
      type: item.type,
      facility: {
        name: fence.name,
        addressLine1: fence.addressLine1,
        city: fence.city,
        state: fence.state,
        timezone: fence.timezone,
      },
      appointmentStart: item.appointmentStart,
      appointmentEnd: item.appointmentEnd,
      geofence:
        fence.latitude !== null && fence.longitude !== null && fence.geofenceRadiusM !== null
          ? { latitude: fence.latitude, longitude: fence.longitude, radiusM: fence.geofenceRadiusM }
          : null,
      events: item.events.map((event) => ({
        type: event.type,
        source: event.source,
        occurredAt: event.occurredAt,
      })),
      nextEvents: nextEvents(types),
      freeTimeMinutes: item.rules.freeTimeMinutes,
      clock: {
        status: result.status,
        arrivedAt: result.arrivedAt,
        departedAt: result.departedAt,
        clockStartAt: result.clockStartAt,
        freeTimeEndsAt: result.freeTimeEndsAt,
        detentionMinutes: result.detentionMinutes,
        waitedMinutes: result.waitedMinutes,
      },
    };
  }

  /** Records one event. Repeating a type that is already recorded changes nothing. */
  async record(
    grant: DetentionGrant,
    input: DriverEventInput,
    now = new Date(),
  ): Promise<DriverDetentionView> {
    return withTenant(this.pool, { organizationId: grant.organizationId }, async ({ client }) => {
      if (!(await this.enabled(client))) {
        throw new ForbiddenException({
          statusCode: 403,
          code: "module_not_enabled",
          message: "Loadlane Detention is not switched on for this organization.",
        });
      }
      const [item] = await loadStopContexts(client, [input.stopId]);
      if (!item || item.transport.id !== grant.transportId) throw new NotFoundException();

      const age = now.getTime() - input.occurredAt.getTime();
      if (age > this.maxBackdateMs) {
        throw new ConflictException({
          statusCode: 409,
          code: "event_too_old",
          message:
            "That time is too long ago to report from this page. Tell your dispatcher; they will enter it.",
        });
      }
      if (age < -MAX_CLOCK_SKEW_MS) {
        throw new ValidationFailedError([
          {
            path: "occurredAt",
            message: "is in the future",
            code: "invalid_value",
          },
        ]);
      }

      const types = new Set(item.events.map((event) => event.type));
      if (types.has(input.type)) return this.build(client, grant, now);
      if (input.type !== "arrived" && !types.has("arrived")) {
        throw new ConflictException({
          statusCode: 409,
          code: "arrival_required",
          message: "Tap Arrived first.",
        });
      }
      if (types.has("departed")) {
        throw new ConflictException({
          statusCode: 409,
          code: "already_departed",
          message: "This stop is finished.",
        });
      }

      const sharing = await this.sharing(client, grant.linkId);
      const hasPosition = input.latitude != null && input.longitude != null;
      let latitude: number | null = null;
      let longitude: number | null = null;
      let accuracyM: number | null = null;

      if (input.source === "geofence") {
        if (!sharing) {
          throw new ForbiddenException({
            statusCode: 403,
            code: "consent_required",
            message: "The driver has not agreed to share a position.",
          });
        }
        const place = item.facility;
        if (
          !hasPosition ||
          place.latitude === null ||
          place.longitude === null ||
          place.geofenceRadiusM === null
        ) {
          throw new ValidationFailedError([
            {
              path: "latitude",
              message: "a position and a geofence are needed",
              code: "invalid_value",
            },
          ]);
        }
        const state = geofenceState(
          { latitude: place.latitude, longitude: place.longitude, radiusM: place.geofenceRadiusM },
          { latitude: input.latitude as number, longitude: input.longitude as number },
          input.accuracyM,
        );
        const wanted = input.type === "arrived" ? "inside" : "outside";
        if ((input.type !== "arrived" && input.type !== "departed") || state !== wanted) {
          throw new ConflictException({
            statusCode: 409,
            code: "geofence_mismatch",
            message:
              "The reported position does not show the truck entering or leaving the facility.",
          });
        }
      }
      if (hasPosition && sharing) {
        latitude = input.latitude as number;
        longitude = input.longitude as number;
        accuracyM = input.accuracyM ?? null;
      }

      // The server's own clock stamps the report (recorded_at); the device's time stays as occurred_at.
      await appendStopEvent(client, {
        organizationId: grant.organizationId,
        stopId: input.stopId,
        type: input.type,
        source: input.source,
        occurredAt: input.occurredAt,
        latitude,
        longitude,
        accuracyM,
        driverLinkId: grant.linkId,
        recordedByUserId: null,
        note: null,
        now,
      });
      await client.query(
        `INSERT INTO audit_log (organization_id, actor_type, action, entity_type, entity_id, changes)
         VALUES ($1, 'system', 'stop_event.recorded', 'stop', $2, $3)`,
        [
          grant.organizationId,
          input.stopId,
          JSON.stringify({ type: input.type, source: input.source, driverLinkId: grant.linkId }),
        ],
      );
      return this.build(client, grant, now);
    });
  }
}
