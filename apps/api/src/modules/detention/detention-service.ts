import { ConflictException, NotFoundException } from "@nestjs/common";
import { withTenant } from "@loadlane/db";
import {
  BILLED_CLAIM_STATUSES,
  CLAIM_TRANSITIONS,
  DETENTION_ENGINE_VERSION,
  canClaimTransition,
  type ClaimStatus,
  type DetentionResult,
  type DetentionRules,
  type StopEventType,
} from "@loadlane/shared";
import type pg from "pg";
import { ValidationFailedError } from "../../platform/validation.ts";
import {
  assertDetentionEnabled,
  evaluateStop,
  effectiveEvents,
  loadStopContexts,
  transportReference,
  type RulesSource,
  type StopContext,
  type StoredStopEvent,
} from "./detention-core.ts";
import {
  appendStopEvent,
  gradeEvents,
  loadTrail,
  verifyChain,
  type ChainReport,
  type EventEvidence,
} from "./evidence-chain.ts";

type Row = Record<string, unknown>;

export interface DetentionContext {
  organizationId: string;
  userId: string;
  requestId?: string | undefined;
}

/** A stop as the dispatcher board shows it. */
export interface BoardItem {
  stopId: string;
  transportId: string;
  reference: string;
  phase: "expected" | "waiting" | "departed";
  stopType: "pickup" | "delivery";
  customer: { id: string; name: string };
  facility: StopContext["facility"];
  driverName: string | null;
  appointmentStart: string;
  appointmentEnd: string;
  result: DetentionResult;
  /** Minutes until the free time ends; negative once detention runs. Null when no clock runs. */
  freeTimeRemainingMinutes: number | null;
  rulesSource: RulesSource;
  hourlyRateCents: number;
  lastEvent: { type: StopEventType; source: string; occurredAt: string } | null;
  claimId: string | null;
}

export interface StopDetail extends Omit<BoardItem, "phase" | "freeTimeRemainingMinutes"> {
  sequence: number;
  rules: DetentionRules;
  billingEmail: string | null;
  events: StoredStopEvent[];
  /** How well each event is backed up (ADR 0028). */
  evidence: EventEvidence[];
  /** Whether the stored events still match their seals. */
  chain: ChainReport;
  /** The truck named for this transport, whose own unit may back up the times (ADR 0029). */
  vehicle: { id: string; name: string } | null;
  claim: { id: string; status: ClaimStatus; amountCents: number } | null;
}

export interface DriverRow {
  id: string;
  name: string;
  phone: string | null;
  archived: boolean;
}

export interface TermsRow {
  id: string;
  customerId: string;
  customerName: string;
  locationId: string | null;
  locationName: string | null;
  freeTimeMinutes: number;
  hourlyRateCents: number;
  billingIncrementMinutes: number;
  rounding: string;
  lateArrivalRule: string;
  appointmentAnchor: string;
  billingEmail: string | null;
}

export interface TermsInput {
  customerId: string;
  locationId?: string | null | undefined;
  freeTimeMinutes: number;
  hourlyRateCents: number;
  billingIncrementMinutes: number;
  rounding: string;
  lateArrivalRule: string;
  appointmentAnchor: string;
  billingEmail?: string | null | undefined;
}

export interface Kpis {
  from: string;
  to: string;
  stopsWithDetention: number;
  finishedStops: number;
  detentionHours: number;
  billableCents: number;
  billedCents: number;
  paidCents: number;
  /** Paid divided by billed, in basis points; null when nothing was billed. */
  collectionRateBp: number | null;
  topFacilities: {
    facilityId: string;
    name: string;
    city: string;
    state: string;
    stops: number;
    averageWaitMinutes: number;
    detentionMinutes: number;
  }[];
  perCustomer: {
    customerId: string;
    name: string;
    stops: number;
    detentionMinutes: number;
    billableCents: number;
    billedCents: number;
    paidCents: number;
  }[];
}

const BOARD_LIMIT = 100;

function minutesBetween(from: string, to: Date): number {
  return Math.round(((new Date(from).getTime() - to.getTime()) / 60_000) * 10) / 10;
}

export class DetentionService {
  constructor(private readonly pool: pg.Pool) {}

  private tenant(context: DetentionContext) {
    return { organizationId: context.organizationId, userId: context.userId };
  }

  /** Runs inside the organization after checking that the module is on. */
  private async inside<T>(
    context: DetentionContext,
    fn: (client: pg.PoolClient) => Promise<T>,
  ): Promise<T> {
    return withTenant(this.pool, this.tenant(context), async ({ client }) => {
      await assertDetentionEnabled(client);
      return fn(client);
    });
  }

  private async audit(
    client: pg.PoolClient,
    context: DetentionContext,
    action: string,
    entityType: string,
    entityId: string,
    changes: unknown,
  ): Promise<void> {
    await client.query(
      `INSERT INTO audit_log (organization_id, actor_type, actor_user_id, action, entity_type, entity_id, changes, request_id)
       VALUES ($1, 'user', $2, $3, $4, $5, $6, $7)`,
      [
        context.organizationId,
        context.userId,
        action,
        entityType,
        entityId,
        JSON.stringify(changes),
        context.requestId ?? null,
      ],
    );
  }

  // ---- drivers ---------------------------------------------------------------------------------

  async listDrivers(context: DetentionContext): Promise<{ items: DriverRow[] }> {
    return this.inside(context, async (client) => {
      const result = await client.query<Row>(
        "SELECT id, name, phone, archived_at FROM driver ORDER BY archived_at IS NOT NULL, name LIMIT 500",
      );
      return { items: result.rows.map(driverRow) };
    });
  }

  async createDriver(
    context: DetentionContext,
    input: { name: string; phone?: string | null | undefined },
  ): Promise<DriverRow> {
    return this.inside(context, async (client) => {
      const result = await client.query<Row>(
        "INSERT INTO driver (organization_id, name, phone) VALUES ($1, $2, $3) RETURNING id, name, phone, archived_at",
        [context.organizationId, input.name, input.phone ?? null],
      );
      const row = driverRow(result.rows[0] as Row);
      await this.audit(client, context, "driver.created", "driver", row.id, {});
      return row;
    });
  }

  async updateDriver(
    context: DetentionContext,
    id: string,
    patch: {
      name?: string | undefined;
      phone?: string | null | undefined;
      archived?: boolean | undefined;
    },
  ): Promise<DriverRow> {
    return this.inside(context, async (client) => {
      const result = await client.query<Row>(
        `UPDATE driver SET name = COALESCE($2, name),
                phone = CASE WHEN $3::boolean THEN $4 ELSE phone END,
                archived_at = CASE WHEN $5::boolean IS NULL THEN archived_at WHEN $5::boolean THEN COALESCE(archived_at, now()) ELSE NULL END
         WHERE id = $1 RETURNING id, name, phone, archived_at`,
        [
          id,
          patch.name ?? null,
          patch.phone !== undefined,
          patch.phone ?? null,
          patch.archived ?? null,
        ],
      );
      const row = result.rows[0];
      if (!row) throw new NotFoundException();
      await this.audit(client, context, "driver.updated", "driver", id, {
        fields: Object.keys(patch),
      });
      return driverRow(row);
    });
  }

  // ---- terms and facilities --------------------------------------------------------------------

  async listTerms(context: DetentionContext): Promise<{ items: TermsRow[] }> {
    return this.inside(context, async (client) => {
      const result = await client.query<Row>(
        `SELECT d.*, c.name AS customer_name, l.name AS location_name
         FROM detention_terms d
         JOIN customer c ON c.id = d.customer_id
         LEFT JOIN location l ON l.id = d.location_id
         ORDER BY c.name, l.name NULLS FIRST LIMIT 500`,
      );
      return { items: result.rows.map(termsRow) };
    });
  }

  async putTerms(context: DetentionContext, input: TermsInput): Promise<TermsRow> {
    return this.inside(context, async (client) => {
      const locationId = input.locationId ?? null;
      const checks = await client.query(
        "SELECT (SELECT count(*) FROM customer WHERE id = $1 AND archived_at IS NULL) AS c, (SELECT count(*) FROM location WHERE id = $2) AS l",
        [input.customerId, locationId],
      );
      const found = checks.rows[0] as { c: string; l: string };
      const errors = [];
      if (Number(found.c) === 0)
        errors.push({
          path: "customerId",
          message: "not found or archived",
          code: "invalid_reference",
        });
      if (locationId !== null && Number(found.l) === 0)
        errors.push({ path: "locationId", message: "not found", code: "invalid_reference" });
      if (errors.length > 0) throw new ValidationFailedError(errors);

      const values = [
        context.organizationId,
        input.customerId,
        locationId,
        input.freeTimeMinutes,
        input.hourlyRateCents,
        input.billingIncrementMinutes,
        input.rounding,
        input.lateArrivalRule,
        input.appointmentAnchor,
        input.billingEmail ?? null,
        context.userId,
      ];
      const updated = await client.query<Row>(
        `UPDATE detention_terms SET free_time_minutes = $3, hourly_rate_cents = $4, billing_increment_minutes = $5,
                rounding = $6, late_arrival_rule = $7, appointment_anchor = $8, billing_email = $9
         WHERE customer_id = $1 AND location_id IS NOT DISTINCT FROM $2::uuid RETURNING id`,
        values.slice(1, 10),
      );
      let id = updated.rows[0]?.["id"] as string | undefined;
      if (!id) {
        const inserted = await client.query<Row>(
          `INSERT INTO detention_terms (organization_id, customer_id, location_id, free_time_minutes, hourly_rate_cents,
                  billing_increment_minutes, rounding, late_arrival_rule, appointment_anchor, billing_email, created_by_user_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
          values,
        );
        id = inserted.rows[0]?.["id"] as string;
      }
      await this.audit(client, context, "detention_terms.saved", "detention_terms", id, {
        customerId: input.customerId,
        locationId,
      });
      const result = await client.query<Row>(
        `SELECT d.*, c.name AS customer_name, l.name AS location_name FROM detention_terms d
         JOIN customer c ON c.id = d.customer_id LEFT JOIN location l ON l.id = d.location_id WHERE d.id = $1`,
        [id],
      );
      return termsRow(result.rows[0] as Row);
    });
  }

  async deleteTerms(context: DetentionContext, id: string): Promise<void> {
    await this.inside(context, async (client) => {
      const result = await client.query("DELETE FROM detention_terms WHERE id = $1", [id]);
      if (result.rowCount === 0) throw new NotFoundException();
      await this.audit(client, context, "detention_terms.deleted", "detention_terms", id, {});
    });
  }

  /** Facilities with their geofence and free time, for the settings page. */
  async listFacilities(context: DetentionContext): Promise<{
    items: {
      id: string;
      name: string;
      city: string;
      state: string;
      hasCoordinates: boolean;
      geofenceRadiusM: number | null;
      detentionFreeTimeMinutes: number | null;
    }[];
  }> {
    return this.inside(context, async (client) => {
      const result = await client.query<Row>(
        `SELECT id, name, city, state, latitude IS NOT NULL AS has_coordinates, geofence_radius_m, detention_free_time_minutes
         FROM location WHERE archived_at IS NULL ORDER BY name LIMIT 500`,
      );
      return {
        items: result.rows.map((row) => ({
          id: row["id"] as string,
          name: row["name"] as string,
          city: row["city"] as string,
          state: row["state"] as string,
          hasCoordinates: row["has_coordinates"] === true,
          geofenceRadiusM: (row["geofence_radius_m"] as number | null) ?? null,
          detentionFreeTimeMinutes: (row["detention_free_time_minutes"] as number | null) ?? null,
        })),
      };
    });
  }

  async updateFacility(
    context: DetentionContext,
    id: string,
    patch: {
      geofenceRadiusM?: number | null | undefined;
      detentionFreeTimeMinutes?: number | null | undefined;
    },
  ): Promise<void> {
    await this.inside(context, async (client) => {
      const result = await client.query(
        `UPDATE location SET
           geofence_radius_m = CASE WHEN $2::boolean THEN $3::integer ELSE geofence_radius_m END,
           detention_free_time_minutes = CASE WHEN $4::boolean THEN $5::integer ELSE detention_free_time_minutes END
         WHERE id = $1`,
        [
          id,
          patch.geofenceRadiusM !== undefined,
          patch.geofenceRadiusM ?? null,
          patch.detentionFreeTimeMinutes !== undefined,
          patch.detentionFreeTimeMinutes ?? null,
        ],
      );
      if (result.rowCount === 0) throw new NotFoundException();
      await this.audit(
        client,
        context,
        "location.detention_settings_changed",
        "location",
        id,
        patch,
      );
    });
  }

  // ---- board and stops -------------------------------------------------------------------------

  async board(
    context: DetentionContext,
    now = new Date(),
  ): Promise<{ generatedAt: string; items: BoardItem[] }> {
    return this.inside(context, async (client) => {
      const ids = await client.query<{ id: string }>(
        `SELECT s.id FROM stop s JOIN transport t ON t.id = s.transport_id
         WHERE t.status <> 'cancelled' AND (
           (EXISTS (SELECT 1 FROM stop_event e WHERE e.stop_id = s.id AND e.type = 'arrived')
             AND NOT EXISTS (SELECT 1 FROM stop_event e WHERE e.stop_id = s.id AND e.type = 'departed'))
           OR (NOT EXISTS (SELECT 1 FROM stop_event e WHERE e.stop_id = s.id AND e.type = 'arrived')
             AND s.window_end BETWEEN now() - interval '12 hours' AND now() + interval '24 hours')
           OR EXISTS (SELECT 1 FROM stop_event e WHERE e.stop_id = s.id AND e.type = 'departed'
             AND e.occurred_at > now() - interval '24 hours'))
         ORDER BY s.window_start LIMIT ${BOARD_LIMIT}`,
      );
      const contexts = await loadStopContexts(
        client,
        ids.rows.map((row) => row.id),
      );
      const claims = await this.claimsByStop(
        client,
        contexts.map((item) => item.stopId),
      );
      const items = contexts.map((item) =>
        this.boardItem(item, now, claims.get(item.stopId) ?? null),
      );
      // Waiting trucks first, the longest wait on top; then expected; then those who left.
      const order = { waiting: 0, expected: 1, departed: 2 } as const;
      items.sort(
        (a, b) =>
          order[a.phase] - order[b.phase] ||
          b.result.detentionMinutes - a.result.detentionMinutes ||
          a.appointmentStart.localeCompare(b.appointmentStart),
      );
      return { generatedAt: now.toISOString(), items };
    });
  }

  /** The stops of one transport in route order, with the clock and claim of each (for the transport page). */
  async transportStops(
    context: DetentionContext,
    transportId: string,
    now = new Date(),
  ): Promise<{ items: BoardItem[] }> {
    return this.inside(context, async (client) => {
      const ids = await client.query<{ id: string }>(
        "SELECT id FROM stop WHERE transport_id = $1 ORDER BY sequence",
        [transportId],
      );
      const contexts = await loadStopContexts(
        client,
        ids.rows.map((row) => row.id),
      );
      const claims = await this.claimsByStop(
        client,
        contexts.map((item) => item.stopId),
      );
      const bySequence = [...contexts].sort((a, b) => a.sequence - b.sequence);
      return {
        items: bySequence.map((item) => this.boardItem(item, now, claims.get(item.stopId) ?? null)),
      };
    });
  }

  private async vehicleOf(
    client: pg.PoolClient,
    transportId: string,
  ): Promise<{ id: string; name: string } | null> {
    const row = await client.query<{ id: string; name: string }>(
      `SELECT v.id, v.name FROM transport_vehicle tv JOIN telematics_vehicle v ON v.id = tv.vehicle_id
       WHERE tv.transport_id = $1`,
      [transportId],
    );
    return row.rows[0] ?? null;
  }

  private async claimsByStop(
    client: pg.PoolClient,
    stopIds: readonly string[],
  ): Promise<Map<string, { id: string; status: ClaimStatus; amountCents: number }>> {
    const map = new Map<string, { id: string; status: ClaimStatus; amountCents: number }>();
    if (stopIds.length === 0) return map;
    const result = await client.query<Row>(
      `SELECT id, stop_id, status, amount_cents FROM detention_claim
       WHERE stop_id = ANY($1::uuid[]) AND status <> 'written_off'`,
      [stopIds],
    );
    for (const row of result.rows)
      map.set(row["stop_id"] as string, {
        id: row["id"] as string,
        status: row["status"] as ClaimStatus,
        amountCents: Number(row["amount_cents"]),
      });
    return map;
  }

  private boardItem(
    item: StopContext,
    now: Date,
    claim: { id: string; status: ClaimStatus; amountCents: number } | null,
  ): BoardItem {
    const result = evaluateStop(item, now);
    const phase: BoardItem["phase"] =
      result.departedAt !== null ? "departed" : result.arrivedAt !== null ? "waiting" : "expected";
    const last = [...item.events].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))[0];
    return {
      stopId: item.stopId,
      transportId: item.transport.id,
      reference: transportReference(item.transport.number),
      phase,
      stopType: item.type,
      customer: item.customer,
      facility: item.facility,
      driverName: item.driverName,
      appointmentStart: item.appointmentStart,
      appointmentEnd: item.appointmentEnd,
      result,
      freeTimeRemainingMinutes:
        phase === "waiting" && result.freeTimeEndsAt !== null
          ? minutesBetween(result.freeTimeEndsAt, now)
          : null,
      rulesSource: item.rulesSource,
      hourlyRateCents: item.rules.hourlyRateCents,
      lastEvent: last
        ? { type: last.type, source: last.source, occurredAt: last.occurredAt }
        : null,
      claimId: claim?.id ?? null,
    };
  }

  async stop(context: DetentionContext, stopId: string, now = new Date()): Promise<StopDetail> {
    return this.inside(context, async (client) => {
      const [item] = await loadStopContexts(client, [stopId]);
      if (!item) throw new NotFoundException();
      const claim = (await this.claimsByStop(client, [stopId])).get(stopId) ?? null;
      const board = this.boardItem(item, now, claim);
      const { phase: _phase, freeTimeRemainingMinutes: _remaining, ...rest } = board;
      void _phase;
      void _remaining;
      const trail = await loadTrail(client, item);
      return {
        ...rest,
        sequence: item.sequence,
        rules: item.rules,
        billingEmail: item.billingEmail,
        events: item.events,
        evidence: gradeEvents(item.events, item.facility, trail),
        chain: await verifyChain(client, stopId),
        vehicle: await this.vehicleOf(client, item.transport.id),
        claim,
      };
    });
  }

  /** A dispatcher records or corrects an event. The newest dispatcher entry of a type counts (ADR 0026). */
  async recordEvent(
    context: DetentionContext,
    stopId: string,
    input: { type: StopEventType; occurredAt: Date; note?: string | null | undefined },
    now = new Date(),
  ): Promise<StopDetail> {
    await this.inside(context, async (client) => {
      const exists = await client.query("SELECT 1 FROM stop WHERE id = $1", [stopId]);
      if (exists.rowCount === 0) throw new NotFoundException();
      if (input.occurredAt.getTime() > now.getTime() + 5 * 60_000) {
        throw new ValidationFailedError([
          { path: "occurredAt", message: "cannot be in the future", code: "invalid_value" },
        ]);
      }
      const live = await client.query(
        "SELECT 1 FROM detention_claim WHERE stop_id = $1 AND status <> 'written_off'",
        [stopId],
      );
      if ((live.rowCount ?? 0) > 0) {
        throw new ConflictException({
          statusCode: 409,
          code: "claim_exists",
          message: "This stop already has a claim, so its events can no longer be changed.",
        });
      }
      const eventId = await appendStopEvent(client, {
        organizationId: context.organizationId,
        stopId,
        type: input.type,
        source: "dispatcher",
        occurredAt: input.occurredAt,
        latitude: null,
        longitude: null,
        accuracyM: null,
        driverLinkId: null,
        recordedByUserId: context.userId,
        note: input.note ?? null,
        now,
      });
      await this.audit(client, context, "stop_event.recorded", "stop", stopId, {
        eventId,
        type: input.type,
        source: "dispatcher",
      });
    });
    return this.stop(context, stopId, now);
  }

  // ---- key figures -----------------------------------------------------------------------------

  /** Figures for stops that were left in the period. Everything comes from stored events and claims. */
  async kpis(context: DetentionContext, from: Date, to: Date): Promise<Kpis> {
    return this.inside(context, async (client) => {
      const ids = await client.query<{ stop_id: string }>(
        `SELECT DISTINCT stop_id FROM stop_event WHERE type = 'departed' AND occurred_at >= $1 AND occurred_at < $2 LIMIT 2000`,
        [from, to],
      );
      const contexts = await loadStopContexts(
        client,
        ids.rows.map((row) => row.stop_id),
      );
      const claims = await client.query<Row>(
        `SELECT stop_id, status, amount_cents FROM detention_claim
         WHERE stop_id = ANY($1::uuid[]) AND status <> 'written_off'`,
        [contexts.map((item) => item.stopId)],
      );
      const claimByStop = new Map(
        claims.rows.map((row) => [
          row["stop_id"] as string,
          { status: row["status"] as ClaimStatus, cents: Number(row["amount_cents"]) },
        ]),
      );

      let detentionMinutes = 0;
      let billableCents = 0;
      let billedCents = 0;
      let paidCents = 0;
      let withDetention = 0;
      const facilities = new Map<
        string,
        {
          name: string;
          city: string;
          state: string;
          stops: number;
          waited: number;
          detention: number;
        }
      >();
      const customers = new Map<
        string,
        {
          name: string;
          stops: number;
          minutes: number;
          billable: number;
          billed: number;
          paid: number;
        }
      >();
      for (const item of contexts) {
        const result = evaluateStop(item);
        if (result.status !== "completed") continue;
        const billable = result.amountCents;
        detentionMinutes += result.billableMinutes;
        billableCents += billable;
        if (result.billableMinutes > 0) withDetention += 1;
        const claim = claimByStop.get(item.stopId);
        const billed = claim && BILLED_CLAIM_STATUSES.includes(claim.status) ? claim.cents : 0;
        const paid = claim?.status === "paid" ? claim.cents : 0;
        billedCents += billed;
        paidCents += paid;

        const facility = facilities.get(item.facility.id) ?? {
          name: item.facility.name,
          city: item.facility.city,
          state: item.facility.state,
          stops: 0,
          waited: 0,
          detention: 0,
        };
        facility.stops += 1;
        facility.waited += result.waitedMinutes;
        facility.detention += result.billableMinutes;
        facilities.set(item.facility.id, facility);

        const customer = customers.get(item.customer.id) ?? {
          name: item.customer.name,
          stops: 0,
          minutes: 0,
          billable: 0,
          billed: 0,
          paid: 0,
        };
        customer.stops += 1;
        customer.minutes += result.billableMinutes;
        customer.billable += billable;
        customer.billed += billed;
        customer.paid += paid;
        customers.set(item.customer.id, customer);
      }

      return {
        from: from.toISOString(),
        to: to.toISOString(),
        stopsWithDetention: withDetention,
        finishedStops: [...facilities.values()].reduce((sum, item) => sum + item.stops, 0),
        detentionHours: Math.round((detentionMinutes / 60) * 100) / 100,
        billableCents,
        billedCents,
        paidCents,
        collectionRateBp: billedCents === 0 ? null : Math.round((paidCents * 10_000) / billedCents),
        topFacilities: [...facilities.entries()]
          .map(([facilityId, item]) => ({
            facilityId,
            name: item.name,
            city: item.city,
            state: item.state,
            stops: item.stops,
            averageWaitMinutes: Math.round(item.waited / item.stops),
            detentionMinutes: item.detention,
          }))
          .sort((a, b) => b.averageWaitMinutes - a.averageWaitMinutes)
          .slice(0, 5),
        perCustomer: [...customers.entries()]
          .map(([customerId, item]) => ({
            customerId,
            name: item.name,
            stops: item.stops,
            detentionMinutes: item.minutes,
            billableCents: item.billable,
            billedCents: item.billed,
            paidCents: item.paid,
          }))
          .sort((a, b) => b.billableCents - a.billableCents)
          .slice(0, 20),
      };
    });
  }

  // ---- claims ----------------------------------------------------------------------------------

  /** Makes a claim for a finished stop: the calculation is frozen into the claim and never changes. */
  async createClaim(
    context: DetentionContext,
    stopId: string,
    now = new Date(),
    automatic = false,
  ): Promise<ClaimDetail> {
    const id = await this.inside(context, async (client) => {
      const [item] = await loadStopContexts(client, [stopId]);
      if (!item) throw new NotFoundException();
      const result = evaluateStop(item);
      const refuse = (code: string, message: string): never => {
        throw new ConflictException({ statusCode: 409, code, message });
      };
      if (result.status === "forfeited")
        refuse(
          "claim_forfeited",
          "The truck arrived late, and this customer's rule forfeits the claim.",
        );
      if (result.status !== "completed")
        refuse(
          "stop_not_finished",
          "The truck has not arrived and left yet, so there is nothing to claim.",
        );
      if (result.issues.length > 0)
        refuse(
          "events_inconsistent",
          "The recorded times do not fit together. Correct them first.",
        );
      if (result.billableMinutes <= 0)
        refuse("no_detention", "The truck left within the free time, so there is no detention.");
      const snapshot = {
        engineVersion: DETENTION_ENGINE_VERSION,
        createdAt: now.toISOString(),
        transport: { id: item.transport.id, reference: transportReference(item.transport.number) },
        stop: { id: item.stopId, sequence: item.sequence, type: item.type },
        customer: item.customer,
        facility: item.facility,
        driverName: item.driverName,
        appointment: { start: item.appointmentStart, end: item.appointmentEnd },
        rules: item.rules,
        rulesSource: item.rulesSource,
        billingEmail: item.billingEmail,
        events: item.events,
        usedEvents: effectiveEvents(item.events),
        evidence: gradeEvents(item.events, item.facility, await loadTrail(client, item)),
        chain: await verifyChain(client, stopId),
        result,
        positions: await this.positionsNear(client, item, result),
        documents: await this.documentsOf(client, item.transport.id),
      };
      const inserted = await client
        .query<{ id: string }>(
          `INSERT INTO detention_claim (organization_id, stop_id, customer_id, engine_version, billable_minutes,
                  hourly_rate_cents, amount_cents, snapshot, created_by_user_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
          [
            context.organizationId,
            stopId,
            item.customer.id,
            DETENTION_ENGINE_VERSION,
            result.billableMinutes,
            item.rules.hourlyRateCents,
            result.amountCents,
            JSON.stringify(snapshot),
            context.userId,
          ],
        )
        .catch((error: unknown) => {
          if ((error as { code?: string }).code === "23505")
            return refuse("claim_exists", "This stop already has a claim.");
          throw error;
        });
      const claimId = inserted.rows[0]?.id as string;
      await client.query(
        `INSERT INTO detention_claim_event (organization_id, claim_id, kind, to_status, actor_user_id, note)
         VALUES ($1, $2, 'created', 'draft', $3, $4)`,
        [
          context.organizationId,
          claimId,
          context.userId,
          automatic ? "Created automatically (automation setting)" : null,
        ],
      );
      await this.audit(client, context, "detention_claim.created", "detention_claim", claimId, {
        stopId,
        amountCents: result.amountCents,
        ...(automatic ? { automatic: true } : {}),
      });
      return claimId;
    });
    return this.claim(context, id);
  }

  /** GPS points of the truck during the stop (half an hour before arrival to half an hour after departure), at most 300. */
  private async positionsNear(
    client: pg.PoolClient,
    item: StopContext,
    result: DetentionResult,
  ): Promise<ClaimSnapshot["positions"]> {
    if (!result.arrivedAt || !result.departedAt) return [];
    const from = new Date(new Date(result.arrivedAt).getTime() - 30 * 60_000);
    const to = new Date(new Date(result.departedAt).getTime() + 30 * 60_000);
    const rows = await client.query<Row>(
      `SELECT latitude, longitude, accuracy_m, recorded_at FROM position_event
       WHERE transport_id = $1 AND recorded_at BETWEEN $2 AND $3 AND low_quality = false
       ORDER BY recorded_at LIMIT 300`,
      [item.transport.id, from, to],
    );
    return rows.rows.map((row) => ({
      latitude: row["latitude"] as number,
      longitude: row["longitude"] as number,
      accuracyM: (row["accuracy_m"] as number | null) ?? null,
      recordedAt: iso(row["recorded_at"]),
    }));
  }

  private async documentsOf(
    client: pg.PoolClient,
    transportId: string,
  ): Promise<ClaimSnapshot["documents"]> {
    const rows = await client.query<Row>(
      `SELECT type, filename, content_type, storage_key, created_at FROM document
       WHERE transport_id = $1 AND deleted_at IS NULL ORDER BY created_at LIMIT 20`,
      [transportId],
    );
    return rows.rows.map((row) => ({
      type: row["type"] as string,
      filename: row["filename"] as string,
      contentType: row["content_type"] as string,
      storageKey: row["storage_key"] as string,
      createdAt: iso(row["created_at"]),
    }));
  }

  async listClaims(
    context: DetentionContext,
    status?: ClaimStatus,
  ): Promise<{ items: ClaimSummary[] }> {
    return this.inside(context, async (client) => {
      const result = await client.query<Row>(
        `SELECT c.id, c.status, c.billable_minutes, c.amount_cents, c.created_at, c.status_changed_at, c.snapshot,
                cu.name AS customer_name
         FROM detention_claim c JOIN customer cu ON cu.id = c.customer_id
         ${status ? "WHERE c.status = $1" : ""}
         ORDER BY c.created_at DESC LIMIT 200`,
        status ? [status] : [],
      );
      return { items: result.rows.map(claimSummary) };
    });
  }

  async claim(context: DetentionContext, id: string): Promise<ClaimDetail> {
    return this.inside(context, (client) => this.loadClaim(client, id));
  }

  async loadClaim(client: pg.PoolClient, id: string): Promise<ClaimDetail> {
    const result = await client.query<Row>(
      `SELECT c.id, c.stop_id, c.status, c.billable_minutes, c.hourly_rate_cents, c.amount_cents, c.created_at,
              c.status_changed_at, c.snapshot, c.pdf_storage_key, cu.name AS customer_name
       FROM detention_claim c JOIN customer cu ON cu.id = c.customer_id WHERE c.id = $1`,
      [id],
    );
    const row = result.rows[0];
    if (!row) throw new NotFoundException();
    const history = await client.query<Row>(
      `SELECT e.kind, e.from_status, e.to_status, e.recipient, e.note, e.created_at, u.display_name
       FROM detention_claim_event e LEFT JOIN app_user u ON u.id = e.actor_user_id
       WHERE e.claim_id = $1 ORDER BY e.created_at, e.id`,
      [id],
    );
    const status = row["status"] as ClaimStatus;
    return {
      ...claimSummary(row),
      stopId: row["stop_id"] as string,
      hourlyRateCents: row["hourly_rate_cents"] as number,
      snapshot: row["snapshot"] as ClaimSnapshot,
      hasPdf: true,
      allowedStatuses: [...CLAIM_TRANSITIONS[status]].filter((next) => next !== "sent"),
      history: history.rows.map((entry) => ({
        kind: entry["kind"] as string,
        fromStatus: (entry["from_status"] as string | null) ?? null,
        toStatus: (entry["to_status"] as string | null) ?? null,
        recipient: (entry["recipient"] as string | null) ?? null,
        note: (entry["note"] as string | null) ?? null,
        at: iso(entry["created_at"]),
        by: (entry["display_name"] as string | null) ?? null,
      })),
    };
  }

  /** Changes the status of a claim along the allowed transitions and records it. Sending goes through `markSent`. */
  async setClaimStatus(
    context: DetentionContext,
    id: string,
    to: ClaimStatus,
    note?: string | null,
  ): Promise<ClaimDetail> {
    return this.inside(context, async (client) => {
      await this.changeStatus(client, context, id, to, note ?? null, null);
      return this.loadClaim(client, id);
    });
  }

  /** Used by the send flow too, inside its own transaction. */
  async changeStatus(
    client: pg.PoolClient,
    context: DetentionContext,
    id: string,
    to: ClaimStatus,
    note: string | null,
    recipient: string | null,
  ): Promise<void> {
    const current = await client.query<Row>(
      "SELECT status FROM detention_claim WHERE id = $1 FOR UPDATE",
      [id],
    );
    const row = current.rows[0];
    if (!row) throw new NotFoundException();
    const from = row["status"] as ClaimStatus;
    if (from === to) return;
    if (!canClaimTransition(from, to)) {
      throw new ConflictException({
        statusCode: 409,
        code: "invalid_transition",
        message: `A claim cannot change from ${from} to ${to}.`,
      });
    }
    await client.query(
      "UPDATE detention_claim SET status = $2, status_changed_at = now() WHERE id = $1",
      [id, to],
    );
    await client.query(
      `INSERT INTO detention_claim_event (organization_id, claim_id, kind, from_status, to_status, recipient, actor_user_id, note)
       VALUES ($1, $2, 'status_changed', $3, $4, $5, $6, $7)`,
      [context.organizationId, id, from, to, recipient, context.userId, note],
    );
    await this.audit(client, context, "detention_claim.status_changed", "detention_claim", id, {
      from,
      to,
    });
  }

  /** The tenant helper for the send flow, which runs its own steps around the mail. */
  async withClaim<T>(
    context: DetentionContext,
    fn: (client: pg.PoolClient) => Promise<T>,
  ): Promise<T> {
    return this.inside(context, fn);
  }
}

export interface ClaimSnapshot {
  engineVersion: number;
  createdAt: string;
  transport: { id: string; reference: string };
  stop: { id: string; sequence: number; type: "pickup" | "delivery" };
  customer: { id: string; name: string };
  facility: StopContext["facility"];
  driverName: string | null;
  appointment: { start: string; end: string };
  rules: DetentionRules;
  rulesSource: RulesSource;
  billingEmail: string | null;
  events: StoredStopEvent[];
  usedEvents: { type: StopEventType; occurredAt: string }[];
  /** Evidence grade of every event when the claim was made (ADR 0028). Absent on older claims. */
  evidence?: EventEvidence[];
  /** The seal chain of the stop when the claim was made. Absent on older claims. */
  chain?: ChainReport;
  result: DetentionResult;
  positions: {
    latitude: number;
    longitude: number;
    accuracyM: number | null;
    recordedAt: string;
  }[];
  documents: {
    type: string;
    filename: string;
    contentType: string;
    storageKey: string;
    createdAt: string;
  }[];
}

export interface ClaimSummary {
  id: string;
  status: ClaimStatus;
  customerName: string;
  reference: string;
  facilityName: string;
  billableMinutes: number;
  amountCents: number;
  createdAt: string;
  statusChangedAt: string;
}

export interface ClaimDetail extends ClaimSummary {
  stopId: string;
  hourlyRateCents: number;
  snapshot: ClaimSnapshot;
  hasPdf: boolean;
  allowedStatuses: ClaimStatus[];
  history: {
    kind: string;
    fromStatus: string | null;
    toStatus: string | null;
    recipient: string | null;
    note: string | null;
    at: string;
    by: string | null;
  }[];
}

function iso(value: unknown): string {
  return (value as Date).toISOString();
}

function driverRow(row: Row): DriverRow {
  return {
    id: row["id"] as string,
    name: row["name"] as string,
    phone: (row["phone"] as string | null) ?? null,
    archived: row["archived_at"] !== null,
  };
}

function termsRow(row: Row): TermsRow {
  return {
    id: row["id"] as string,
    customerId: row["customer_id"] as string,
    customerName: row["customer_name"] as string,
    locationId: (row["location_id"] as string | null) ?? null,
    locationName: (row["location_name"] as string | null) ?? null,
    freeTimeMinutes: row["free_time_minutes"] as number,
    hourlyRateCents: row["hourly_rate_cents"] as number,
    billingIncrementMinutes: row["billing_increment_minutes"] as number,
    rounding: row["rounding"] as string,
    lateArrivalRule: row["late_arrival_rule"] as string,
    appointmentAnchor: row["appointment_anchor"] as string,
    billingEmail: (row["billing_email"] as string | null) ?? null,
  };
}

function claimSummary(row: Row): ClaimSummary {
  const snapshot = row["snapshot"] as ClaimSnapshot;
  return {
    id: row["id"] as string,
    status: row["status"] as ClaimStatus,
    customerName: row["customer_name"] as string,
    reference: snapshot.transport.reference,
    facilityName: snapshot.facility.name,
    billableMinutes: row["billable_minutes"] as number,
    amountCents: Number(row["amount_cents"]),
    createdAt: iso(row["created_at"]),
    statusChangedAt: iso(row["status_changed_at"]),
  };
}
