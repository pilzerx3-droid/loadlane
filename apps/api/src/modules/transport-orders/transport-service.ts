import { ConflictException, NotFoundException } from "@nestjs/common";
import { withTenant } from "@loadlane/db";
import {
  alertConditions,
  MISSING_PROOF_DAYS,
  canTransition,
  etaIsCurrent,
  nextTransportStatuses,
  resolveFreight,
  STATUSES_REQUIRING_CARRIER,
  TRANSPORT_STATUSES,
  type EquipmentType,
  type TransportMode,
  type TransportStatus,
} from "@loadlane/shared";
import type pg from "pg";
import { ValidationFailedError, type FieldError } from "../../platform/validation.ts";
import type {
  CreateTransportInput,
  TransportAlert,
  TransportDetail,
  TransportListQuery,
  TransportSummary,
  TransportListResponse,
  UpdateTransportInput,
} from "./transport.schemas.ts";

export interface TransportContext {
  organizationId: string;
  /** The person acting, or for an integration the person who owns the API key. */
  userId: string;
  requestId?: string | undefined;
  /** Set when an API key, not a person, acts: history and audit then say so. */
  apiKeyId?: string | undefined;
}

/** Statuses in which fields and stops may still be changed: before the freight is on the road. */
const EDITABLE_STATUSES: readonly TransportStatus[] = [
  "created",
  "planned",
  "assigned",
  "confirmed",
];

export function transportReference(number: number): string {
  return `LL-${String(number).padStart(6, "0")}`;
}

/** "LL-12", "ll12" and "12" all mean transport number 12. */
export function parseTransportNumber(text: string): number | undefined {
  const match = /^(?:ll-?)?(\d{1,9})$/i.exec(text.trim());
  return match?.[1] === undefined ? undefined : Number(match[1]);
}

function likePattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (character) => `\\${character}`)}%`;
}

type Row = Record<string, unknown>;

const LIST_FROM = `
  FROM transport t
  JOIN customer c ON c.id = t.customer_id
  LEFT JOIN carrier ca ON ca.id = t.carrier_id
  JOIN stop o ON o.transport_id = t.id AND o.sequence = 1
  JOIN LATERAL (SELECT * FROM stop WHERE transport_id = t.id ORDER BY sequence DESC LIMIT 1) d ON true
  JOIN location ol ON ol.id = o.location_id
  JOIN location dl ON dl.id = d.location_id`;

/**
 * Transports with their stops and history (ADR 0014). Every method runs in one transaction under
 * row-level security. Status changes and edits write an audit entry; status changes also write the
 * immutable event.
 */
export class TransportService {
  constructor(private readonly pool: pg.Pool) {}

  async list(context: TransportContext, query: TransportListQuery): Promise<TransportListResponse> {
    const conditions: string[] = [];
    const params: unknown[] = [];
    const add = (sql: string, value: unknown): void => {
      params.push(value);
      conditions.push(sql.replace("?", `$${params.length}`));
    };
    if (query.status && query.status.length > 0)
      add("t.status = ANY(?::transport_status[])", query.status);
    if (query.customerId) add("t.customer_id = ?", query.customerId);
    if (query.carrierId) add("t.carrier_id = ?", query.carrierId);
    if (query.equipment) add("t.equipment = ?", query.equipment);
    if (query.transportMode) add("t.transport_mode = ?", query.transportMode);
    if (query.pickupFrom) add("o.window_start >= ?", query.pickupFrom);
    if (query.pickupTo) add("o.window_start < ?", query.pickupTo);
    if (query.q) {
      const number = parseTransportNumber(query.q);
      params.push(likePattern(query.q));
      const text = `(t.customer_reference ILIKE $${params.length} OR t.purchase_order ILIKE $${params.length} OR t.freight_code ILIKE $${params.length} OR c.name ILIKE $${params.length} OR ca.name ILIKE $${params.length})`;
      if (number === undefined) conditions.push(text);
      else {
        params.push(number);
        conditions.push(`(${text} OR t.number = $${params.length})`);
      }
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    return withTenant(this.pool, this.tenant(context), async ({ client }) => {
      const total = await client.query<{ n: number }>(
        `SELECT count(*)::int AS n ${LIST_FROM} ${where}`,
        params,
      );
      const rows = await client.query<Row>(
        `SELECT t.id, t.number, t.status, t.customer_reference, t.purchase_order, t.created_at,
                t.equipment, t.transport_mode, t.freight_code,
                c.id AS customer_id, c.name AS customer_name, ca.id AS carrier_id, ca.name AS carrier_name,
                ol.city AS origin_city, ol.state AS origin_state, ol.timezone AS origin_timezone, o.window_start AS origin_start,
                dl.city AS destination_city, dl.state AS destination_state, dl.timezone AS destination_timezone, d.window_start AS destination_start
         ${LIST_FROM} ${where}
         ORDER BY t.number DESC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, query.limit, query.offset],
      );
      return {
        items: rows.rows.map((row) => ({
          id: row["id"] as string,
          number: row["number"] as number,
          reference: transportReference(row["number"] as number),
          status: row["status"] as TransportStatus,
          customer: { id: row["customer_id"] as string, name: row["customer_name"] as string },
          carrier:
            row["carrier_id"] === null
              ? null
              : { id: row["carrier_id"] as string, name: row["carrier_name"] as string },
          customerReference: row["customer_reference"] as string | null,
          purchaseOrder: row["purchase_order"] as string | null,
          equipment: row["equipment"] as EquipmentType | null,
          transportMode: row["transport_mode"] as TransportMode | null,
          freightCode: row["freight_code"] as string | null,
          origin: {
            city: row["origin_city"] as string,
            state: row["origin_state"] as string,
            timezone: row["origin_timezone"] as string,
            windowStart: (row["origin_start"] as Date).toISOString(),
          },
          destination: {
            city: row["destination_city"] as string,
            state: row["destination_state"] as string,
            timezone: row["destination_timezone"] as string,
            windowStart: (row["destination_start"] as Date).toISOString(),
          },
          createdAt: (row["created_at"] as Date).toISOString(),
        })),
        page: { limit: query.limit, offset: query.offset, total: total.rows[0]?.n ?? 0 },
      };
    });
  }

  /** Counts for the dashboard. Everything comes from stored transports; nothing is estimated. */
  async summary(context: TransportContext): Promise<TransportSummary> {
    const { items: alerting } = await this.alerts(context);
    return withTenant(this.pool, this.tenant(context), async ({ client }) => {
      const byStatus = await client.query<{ status: TransportStatus; n: number }>(
        "SELECT status, count(*)::int AS n FROM transport GROUP BY status",
      );
      const extra = await client.query<{
        without_carrier: number;
        pickups: number;
        delivered: number;
        without_position: number;
      }>(
        `SELECT
           (SELECT count(*)::int FROM transport WHERE carrier_id IS NULL AND status NOT IN ('cancelled', 'delivered', 'completed')) AS without_carrier,
           (SELECT count(*)::int FROM transport t JOIN stop s ON s.transport_id = t.id AND s.sequence = 1
              WHERE t.status IN ('created', 'planned', 'assigned', 'confirmed')
                AND s.window_start >= now() AND s.window_start < now() + interval '24 hours') AS pickups,
           (SELECT count(*)::int FROM transport_event
              WHERE to_status = 'delivered' AND occurred_at >= now() - interval '7 days') AS delivered,
           (SELECT count(*)::int FROM transport t
              WHERE t.status IN ('loading', 'in_transit', 'at_destination', 'unloading')
                AND NOT EXISTS (SELECT 1 FROM last_position p WHERE p.transport_id = t.id)) AS without_position`,
      );
      const counts = Object.fromEntries(TRANSPORT_STATUSES.map((status) => [status, 0])) as Record<
        TransportStatus,
        number
      >;
      for (const row of byStatus.rows) counts[row.status] = row.n;
      const sum = (statuses: readonly TransportStatus[]) =>
        statuses.reduce((total, status) => total + counts[status], 0);
      const row = extra.rows[0];
      return {
        total: sum(TRANSPORT_STATUSES),
        byStatus: counts,
        active: sum([
          "assigned",
          "confirmed",
          "loading",
          "in_transit",
          "at_destination",
          "unloading",
        ]),
        open: sum(["created", "planned"]),
        withoutCarrier: row?.without_carrier ?? 0,
        pickupsNext24Hours: row?.pickups ?? 0,
        deliveredLast7Days: row?.delivered ?? 0,
        withoutPosition: row?.without_position ?? 0,
        withAlerts: alerting.length,
        etaLate: alerting.filter((item) => item.conditions.includes("eta_late")).length,
      };
    });
  }

  /** Transports with at least one alert condition. Evaluated now, from stored plan and positions only. */
  async alerts(context: TransportContext): Promise<{ items: TransportAlert[] }> {
    return withTenant(this.pool, this.tenant(context), async ({ client }) => {
      const rows = await client.query<Row>(
        `SELECT t.id, t.number, t.status, c.name AS customer_name, ca.name AS carrier_name,
                (SELECT window_end FROM stop WHERE transport_id = t.id AND sequence = 1) AS first_pickup_end,
                (SELECT window_end FROM stop WHERE transport_id = t.id ORDER BY sequence DESC LIMIT 1) AS last_delivery_end,
                p.recorded_at AS last_position_at,
                e.eta_at, e.computed_at AS eta_computed_at,
                EXISTS (SELECT 1 FROM document d WHERE d.transport_id = t.id
                          AND d.type = 'proof_of_delivery' AND d.deleted_at IS NULL) AS has_proof
         FROM transport t
         JOIN customer c ON c.id = t.customer_id
         LEFT JOIN carrier ca ON ca.id = t.carrier_id
         LEFT JOIN last_position p ON p.transport_id = t.id
         LEFT JOIN eta_estimate e ON e.transport_id = t.id
         WHERE t.status NOT IN ('completed', 'cancelled')
           AND (t.status <> 'delivered' OR (
                 NOT EXISTS (SELECT 1 FROM document d WHERE d.transport_id = t.id
                               AND d.type = 'proof_of_delivery' AND d.deleted_at IS NULL)
                 AND EXISTS (SELECT 1 FROM transport_event ev WHERE ev.transport_id = t.id
                               AND ev.to_status = 'delivered'
                               AND ev.occurred_at >= now() - make_interval(days => $1))))
         ORDER BY t.number DESC LIMIT 500`,
        [MISSING_PROOF_DAYS],
      );
      const now = new Date();
      const items: TransportAlert[] = [];
      for (const row of rows.rows) {
        const status = row["status"] as TransportStatus;
        const firstPickupEnd = row["first_pickup_end"] as Date;
        const lastDeliveryEnd = row["last_delivery_end"] as Date;
        const position = row["last_position_at"] as Date | null;
        // An estimate counts only while it is current: an old one describes where the truck was.
        const etaAt = row["eta_at"] as Date | null;
        const estimatedArrival =
          etaAt && etaIsCurrent(row["eta_computed_at"] as Date, now) ? etaAt : null;
        const conditions = alertConditions(
          {
            status,
            firstPickupEnd,
            lastDeliveryEnd,
            lastPositionRecordedAt: position,
            estimatedArrival,
            hasProofOfDelivery: row["has_proof"] === true,
          },
          now,
        );
        if (conditions.length === 0) continue;
        items.push({
          id: row["id"] as string,
          reference: transportReference(row["number"] as number),
          status,
          conditions,
          customerName: row["customer_name"] as string,
          carrierName: row["carrier_name"] as string | null,
          firstPickupEnd: firstPickupEnd.toISOString(),
          lastDeliveryEnd: lastDeliveryEnd.toISOString(),
          lastPositionAt: position ? position.toISOString() : null,
          estimatedArrival: estimatedArrival ? estimatedArrival.toISOString() : null,
        });
      }
      return { items };
    });
  }

  async get(context: TransportContext, id: string): Promise<TransportDetail> {
    return withTenant(this.pool, this.tenant(context), async ({ client }) => {
      const detail = await this.load(client, id);
      if (!detail) throw new NotFoundException();
      return detail;
    });
  }

  async create(context: TransportContext, input: CreateTransportInput): Promise<TransportDetail> {
    return withTenant(this.pool, this.tenant(context), ({ client }) =>
      this.createWithin(client, context, input),
    );
  }

  /** Creates a transport inside a transaction the caller already opened (the CSV import creates many in one). */
  async createWithin(
    client: pg.PoolClient,
    context: TransportContext,
    input: CreateTransportInput,
  ): Promise<TransportDetail> {
    {
      await this.checkReferences(
        client,
        input.customerId,
        input.carrierId,
        input.stops,
        input.driverId,
      );
      const freight = this.freightOf(input);

      // Take the next number. The row lock makes parallel creations wait, so numbers are gapless per organization.
      const counter = await client.query<{ last_number: number }>(
        `INSERT INTO transport_counter (organization_id, last_number) VALUES ($1, 1)
         ON CONFLICT (organization_id) DO UPDATE SET last_number = transport_counter.last_number + 1
         RETURNING last_number`,
        [context.organizationId],
      );
      const number = counter.rows[0]?.last_number ?? 1;

      const created = await client.query<{ id: string }>(
        `INSERT INTO transport (organization_id, number, customer_id, carrier_id, customer_reference, purchase_order, weight_lb, pieces, notes, equipment, transport_mode, freight_code, driver_id, created_by_user_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING id`,
        [
          context.organizationId,
          number,
          input.customerId,
          input.carrierId ?? null,
          input.customerReference ?? null,
          input.purchaseOrder ?? null,
          input.weightLb ?? null,
          input.pieces ?? null,
          input.notes ?? null,
          freight.equipment,
          freight.transportMode,
          freight.freightCode,
          input.driverId ?? null,
          context.userId,
        ],
      );
      const id = created.rows[0]?.id ?? "";
      await this.insertStops(client, context, id, input.stops);
      await client.query(
        `INSERT INTO transport_event (organization_id, transport_id, source, actor_user_id, from_status, to_status, note)
         VALUES ($1, $2, $5::transport_event_source, $3, NULL, 'created', $4)`,
        [
          context.organizationId,
          id,
          context.apiKeyId ? null : context.userId,
          input.quoteId ? "Created from an accepted quote" : null,
          context.apiKeyId ? "integration" : "user",
        ],
      );
      if (input.quoteId) await this.linkQuote(client, context, input.quoteId, input.customerId, id);
      await this.audit(client, context, "transport.created", id, {
        number,
        customerId: input.customerId,
        carrierId: input.carrierId ?? null,
        stops: input.stops.length,
      });
      const detail = await this.load(client, id);
      if (!detail) throw new NotFoundException();
      return detail;
    }
  }

  /**
   * Links an accepted quote to the transport made from it: the quote must be accepted, not yet used
   * and for the same customer. The link is set once and shown on the quote.
   */
  private async linkQuote(
    client: pg.PoolClient,
    context: TransportContext,
    quoteId: string,
    customerId: string,
    transportId: string,
  ): Promise<void> {
    const quote = await client.query<Row>(
      "SELECT status, customer_id, transport_id FROM quote WHERE id = $1 FOR UPDATE",
      [quoteId],
    );
    const row = quote.rows[0];
    const fail = (message: string, code: string): never => {
      throw new ValidationFailedError([{ path: "quoteId", message, code }]);
    };
    if (!row) return fail("not found", "invalid_reference");
    if (row["status"] !== "accepted")
      return fail("only an accepted quote can become a transport", "invalid_value");
    if (row["transport_id"] !== null)
      return fail("this quote already became a transport", "already_used");
    if (row["customer_id"] !== customerId)
      return fail("must be for the same customer as the quote", "invalid_reference");
    await client.query("UPDATE quote SET transport_id = $2 WHERE id = $1", [quoteId, transportId]);
    await this.audit(client, context, "transport.created_from_quote", transportId, { quoteId });
  }

  async update(
    context: TransportContext,
    id: string,
    patch: UpdateTransportInput,
  ): Promise<TransportDetail> {
    return withTenant(this.pool, this.tenant(context), async ({ client }) => {
      const current = await client.query<Row>(
        "SELECT status, carrier_id, customer_id, equipment, transport_mode, freight_code FROM transport WHERE id = $1 FOR UPDATE",
        [id],
      );
      const row = current.rows[0];
      if (!row) throw new NotFoundException();
      const status = row["status"] as TransportStatus;
      if (!EDITABLE_STATUSES.includes(status)) {
        throw new ConflictException({
          statusCode: 409,
          code: "transport_not_editable",
          message: `A transport that is ${status.replace("_", " ")} can no longer be edited.`,
        });
      }
      const carrierId =
        patch.carrierId === undefined ? (row["carrier_id"] as string | null) : patch.carrierId;
      if (carrierId === null && STATUSES_REQUIRING_CARRIER.includes(status)) {
        throw new ConflictException({
          statusCode: 409,
          code: "carrier_required",
          message: `A transport that is ${status} needs a carrier.`,
        });
      }
      await this.checkReferences(
        client,
        patch.customerId,
        patch.carrierId ?? undefined,
        patch.stops,
        patch.driverId ?? undefined,
      );

      const columns: [string, unknown][] = [];
      if (patch.customerId !== undefined) columns.push(["customer_id", patch.customerId]);
      if (patch.carrierId !== undefined) columns.push(["carrier_id", patch.carrierId]);
      if (patch.driverId !== undefined) columns.push(["driver_id", patch.driverId]);
      if (patch.customerReference !== undefined)
        columns.push(["customer_reference", patch.customerReference]);
      if (patch.purchaseOrder !== undefined) columns.push(["purchase_order", patch.purchaseOrder]);
      if (patch.weightLb !== undefined) columns.push(["weight_lb", patch.weightLb]);
      if (patch.pieces !== undefined) columns.push(["pieces", patch.pieces]);
      if (patch.notes !== undefined) columns.push(["notes", patch.notes]);
      if (
        patch.equipment !== undefined ||
        patch.transportMode !== undefined ||
        patch.freightCode !== undefined
      ) {
        // A new code decides equipment and mode; without one, the stored code must still agree.
        const freight = this.freightOf({
          equipment:
            patch.equipment === undefined
              ? patch.freightCode
                ? null
                : (row["equipment"] as EquipmentType | null)
              : patch.equipment,
          transportMode:
            patch.transportMode === undefined
              ? patch.freightCode
                ? null
                : (row["transport_mode"] as TransportMode | null)
              : patch.transportMode,
          freightCode:
            patch.freightCode === undefined
              ? (row["freight_code"] as string | null)
              : patch.freightCode,
        });
        columns.push(["equipment", freight.equipment]);
        columns.push(["transport_mode", freight.transportMode]);
        columns.push(["freight_code", freight.freightCode]);
      }
      if (columns.length > 0) {
        await client.query(
          `UPDATE transport SET ${columns.map(([name], index) => `${name} = $${index + 2}`).join(", ")} WHERE id = $1`,
          [id, ...columns.map(([, value]) => value)],
        );
      } else if (patch.stops) {
        await client.query("UPDATE transport SET updated_at = now() WHERE id = $1", [id]);
      }
      if (patch.stops) {
        await client.query("DELETE FROM stop WHERE transport_id = $1", [id]);
        await this.insertStops(client, context, id, patch.stops);
      }
      if (columns.length > 0 || patch.stops) {
        await this.audit(client, context, "transport.updated", id, {
          fields: columns.map(([name]) => name),
          stopsReplaced: patch.stops !== undefined,
        });
      }
      const detail = await this.load(client, id);
      if (!detail) throw new NotFoundException();
      return detail;
    });
  }

  async changeStatus(
    context: TransportContext,
    id: string,
    to: TransportStatus,
    note: string | null | undefined,
  ): Promise<TransportDetail> {
    return withTenant(this.pool, this.tenant(context), async ({ client }) => {
      const current = await client.query<Row>(
        "SELECT status, carrier_id FROM transport WHERE id = $1 FOR UPDATE",
        [id],
      );
      const row = current.rows[0];
      if (!row) throw new NotFoundException();
      const from = row["status"] as TransportStatus;
      if (!canTransition(from, to)) {
        throw new ConflictException({
          statusCode: 409,
          code: "invalid_transition",
          message: `A transport cannot change from ${from} to ${to}.`,
        });
      }
      if (row["carrier_id"] === null && STATUSES_REQUIRING_CARRIER.includes(to)) {
        throw new ConflictException({
          statusCode: 409,
          code: "carrier_required",
          message: "Assign a carrier before moving the transport to this status.",
        });
      }
      await client.query("UPDATE transport SET status = $2 WHERE id = $1", [id, to]);
      await client.query(
        `INSERT INTO transport_event (organization_id, transport_id, source, actor_user_id, from_status, to_status, note)
         VALUES ($1, $2, 'user', $3, $4, $5, $6)`,
        [context.organizationId, id, context.userId, from, to, note ?? null],
      );
      await this.audit(client, context, "transport.status_changed", id, { from, to });
      const detail = await this.load(client, id);
      if (!detail) throw new NotFoundException();
      return detail;
    });
  }

  /** Equipment, mode and code of a transport, made consistent or rejected with field errors. */
  private freightOf(fields: {
    equipment?: EquipmentType | null | undefined;
    transportMode?: TransportMode | null | undefined;
    freightCode?: string | null | undefined;
  }): {
    equipment: EquipmentType | null;
    transportMode: TransportMode | null;
    freightCode: string | null;
  } {
    const resolved = resolveFreight(fields);
    if (!resolved.ok) {
      throw new ValidationFailedError(
        resolved.errors.map((error) => ({ ...error, code: "invalid_value" })),
      );
    }
    return resolved;
  }

  private tenant(context: TransportContext) {
    return { organizationId: context.organizationId, userId: context.userId };
  }

  /** Customer, carrier and locations must exist in this organization and not be archived. */
  private async checkReferences(
    client: pg.PoolClient,
    customerId: string | undefined,
    carrierId: string | null | undefined,
    stops: readonly { locationId: string }[] | undefined,
    driverId?: string | null,
  ): Promise<void> {
    const errors: FieldError[] = [];
    const missing = (path: string): void => {
      errors.push({ path, message: "not found or archived", code: "invalid_reference" });
    };
    const exists = async (table: string, id: string): Promise<boolean> => {
      const result = await client.query(
        `SELECT 1 FROM "${table}" WHERE id = $1 AND archived_at IS NULL`,
        [id],
      );
      return (result.rowCount ?? 0) > 0;
    };
    if (customerId && !(await exists("customer", customerId))) missing("customerId");
    if (carrierId && !(await exists("carrier", carrierId))) missing("carrierId");
    if (driverId && !(await exists("driver", driverId))) missing("driverId");
    for (const [index, stop] of (stops ?? []).entries()) {
      if (!(await exists("location", stop.locationId))) missing(`stops.${index}.locationId`);
    }
    if (errors.length > 0) throw new ValidationFailedError(errors);
  }

  private async insertStops(
    client: pg.PoolClient,
    context: TransportContext,
    transportId: string,
    stops: CreateTransportInput["stops"],
  ): Promise<void> {
    for (const [index, stop] of stops.entries()) {
      await client.query(
        `INSERT INTO stop (organization_id, transport_id, sequence, type, location_id, window_start, window_end, reference, notes)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          context.organizationId,
          transportId,
          index + 1,
          stop.type,
          stop.locationId,
          stop.windowStart,
          stop.windowEnd,
          stop.reference ?? null,
          stop.notes ?? null,
        ],
      );
    }
  }

  private async load(client: pg.PoolClient, id: string): Promise<TransportDetail | undefined> {
    const transport = await client.query<Row>(
      `SELECT t.*, c.name AS customer_name, ca.name AS carrier_name, dr.name AS driver_name
       FROM transport t
       JOIN customer c ON c.id = t.customer_id
       LEFT JOIN carrier ca ON ca.id = t.carrier_id
       LEFT JOIN driver dr ON dr.id = t.driver_id
       WHERE t.id = $1`,
      [id],
    );
    const row = transport.rows[0];
    if (!row) return undefined;
    const stops = await client.query<Row>(
      `SELECT s.id, s.sequence, s.type, s.window_start, s.window_end, s.reference, s.notes,
              l.id AS location_id, l.name AS location_name, l.address_line1, l.address_line2, l.city, l.state, l.postal_code, l.timezone
       FROM stop s JOIN location l ON l.id = s.location_id
       WHERE s.transport_id = $1 ORDER BY s.sequence`,
      [id],
    );
    const events = await client.query<Row>(
      `SELECT e.id, e.occurred_at, e.source, e.actor_user_id, u.display_name, e.from_status, e.to_status, e.note
       FROM transport_event e LEFT JOIN app_user u ON u.id = e.actor_user_id
       WHERE e.transport_id = $1 ORDER BY e.occurred_at DESC, e.id DESC`,
      [id],
    );
    const position = await client.query<Row>(
      `SELECT latitude, longitude, accuracy_m, low_quality, recorded_at, received_at
       FROM last_position WHERE transport_id = $1`,
      [id],
    );
    const last = position.rows[0];
    const status = row["status"] as TransportStatus;
    return {
      id: row["id"] as string,
      number: row["number"] as number,
      reference: transportReference(row["number"] as number),
      status,
      allowedStatuses: [...nextTransportStatuses(status)],
      editable: EDITABLE_STATUSES.includes(status),
      customer: { id: row["customer_id"] as string, name: row["customer_name"] as string },
      carrier:
        row["carrier_id"] === null
          ? null
          : { id: row["carrier_id"] as string, name: row["carrier_name"] as string },
      driver:
        row["driver_id"] === null
          ? null
          : { id: row["driver_id"] as string, name: row["driver_name"] as string },
      customerReference: row["customer_reference"] as string | null,
      purchaseOrder: row["purchase_order"] as string | null,
      weightLb: row["weight_lb"] === null ? null : Number(row["weight_lb"]),
      pieces: row["pieces"] as number | null,
      notes: row["notes"] as string | null,
      equipment: row["equipment"] as EquipmentType | null,
      transportMode: row["transport_mode"] as TransportMode | null,
      freightCode: row["freight_code"] as string | null,
      createdAt: (row["created_at"] as Date).toISOString(),
      updatedAt: (row["updated_at"] as Date).toISOString(),
      lastPosition: last
        ? {
            latitude: last["latitude"] as number,
            longitude: last["longitude"] as number,
            accuracyM: last["accuracy_m"] as number | null,
            lowQuality: last["low_quality"] as boolean,
            recordedAt: (last["recorded_at"] as Date).toISOString(),
            receivedAt: (last["received_at"] as Date).toISOString(),
          }
        : null,
      stops: stops.rows.map((stop) => ({
        id: stop["id"] as string,
        sequence: stop["sequence"] as number,
        type: stop["type"] as "pickup" | "delivery",
        location: {
          id: stop["location_id"] as string,
          name: stop["location_name"] as string,
          addressLine1: stop["address_line1"] as string,
          addressLine2: stop["address_line2"] as string | null,
          city: stop["city"] as string,
          state: stop["state"] as string,
          postalCode: stop["postal_code"] as string,
          timezone: stop["timezone"] as string,
        },
        windowStart: (stop["window_start"] as Date).toISOString(),
        windowEnd: (stop["window_end"] as Date).toISOString(),
        reference: stop["reference"] as string | null,
        notes: stop["notes"] as string | null,
      })),
      events: events.rows.map((event) => ({
        id: event["id"] as string,
        occurredAt: (event["occurred_at"] as Date).toISOString(),
        source: event["source"] as "user" | "driver" | "integration" | "system",
        actor:
          event["actor_user_id"] === null
            ? null
            : {
                id: event["actor_user_id"] as string,
                displayName: event["display_name"] as string,
              },
        fromStatus: event["from_status"] as TransportStatus | null,
        toStatus: event["to_status"] as TransportStatus,
        note: event["note"] as string | null,
      })),
    };
  }

  private async audit(
    client: pg.PoolClient,
    context: TransportContext,
    action: string,
    entityId: string,
    changes: unknown,
  ): Promise<void> {
    // OPEN (legal, ADR 0002): ip and user agent are not recorded until their retention is decided.
    const viaKey = context.apiKeyId !== undefined;
    await client.query(
      `INSERT INTO audit_log (organization_id, actor_type, actor_user_id, action, entity_type, entity_id, changes, request_id)
       VALUES ($1, $7::audit_actor_type, $2, $3, 'transport', $4, $5, $6)`,
      [
        context.organizationId,
        viaKey ? null : context.userId,
        action,
        entityId,
        JSON.stringify(viaKey ? { ...(changes as object), apiKeyId: context.apiKeyId } : changes),
        context.requestId ?? null,
        viaKey ? "api_key" : "user",
      ],
    );
  }
}
