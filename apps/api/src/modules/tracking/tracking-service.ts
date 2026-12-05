import { ConflictException, GoneException, NotFoundException } from "@nestjs/common";
import { withTenant } from "@loadlane/db";
import { CUSTOMER_POSITION_CONSENT_VERSION } from "@loadlane/shared";
import type pg from "pg";
import { hashCapabilityToken, newCapabilityToken } from "../../platform/capability-token.ts";
import { ValidationFailedError } from "../../platform/validation.ts";

export const DEFAULT_TRACKING_DAYS = 30;
export const MAX_TRACKING_DAYS = 90;

export interface TrackingContext {
  organizationId: string;
  userId: string;
  requestId?: string | undefined;
}

export type TrackingLinkState = "active" | "expired" | "revoked";

export interface TrackingLinkSummary {
  id: string;
  transportId: string;
  state: TrackingLinkState;
  expiresAt: string;
  createdAt: string;
  revokedAt: string | null;
  createdBy: { id: string; displayName: string };
  /** Whether this link also shows the last position the driver shared. */
  showsPosition: boolean;
}

export interface CreatedTrackingLink extends TrackingLinkSummary {
  token: string;
  /** The transport's reference (LL-000001), for the e-mail that carries the link. */
  reference: string;
}

/** What the customer's page may show. Nothing else leaves the API through a tracking link. */
export interface PublicTrackingView {
  reference: string;
  customerReference: string | null;
  status: string;
  stops: {
    sequence: number;
    type: "pickup" | "delivery";
    placeName: string;
    city: string;
    state: string;
    windowStart: string;
    windowEnd: string;
    timezone: string;
  }[];
  history: { status: string; occurredAt: string }[];
  /** True when staff switched the position on for this link (it may still be empty). */
  positionShared: boolean;
  /**
   * The last position the driver shared, with the time the phone took it. Present only when the link
   * allows it, the transport is on the road and the driver agreed to a consent text that says the
   * customer can see it. The page marks it stale when it is old; nothing is estimated.
   */
  position: {
    latitude: number;
    longitude: number;
    recordedAt: string;
    accuracyM: number | null;
  } | null;
  /** Only files staff released to the customer, one by one. Never the others. */
  documents: {
    id: string;
    type: string;
    filename: string;
    contentType: string;
    sizeBytes: number;
    sharedAt: string;
  }[];
}

type Row = Record<string, unknown>;

/** Statuses in which a shared position is shown to a customer: while the truck is on the job. */
const ON_THE_ROAD = ["loading", "in_transit", "at_destination", "unloading"];

function summaryOf(row: Row): TrackingLinkSummary {
  const expiresAt = row["expires_at"] as Date;
  const revokedAt = row["revoked_at"] as Date | null;
  return {
    id: row["id"] as string,
    transportId: row["transport_id"] as string,
    state: revokedAt ? "revoked" : expiresAt <= new Date() ? "expired" : "active",
    expiresAt: expiresAt.toISOString(),
    createdAt: (row["created_at"] as Date).toISOString(),
    revokedAt: revokedAt ? revokedAt.toISOString() : null,
    createdBy: {
      id: row["created_by_user_id"] as string,
      displayName: row["display_name"] as string,
    },
    showsPosition: row["show_position"] === true,
  };
}

const SELECT = `SELECT l.id, l.transport_id, l.expires_at, l.revoked_at, l.created_at, l.created_by_user_id, l.show_position, u.display_name
  FROM tracking_link l JOIN app_user u ON u.id = l.created_by_user_id`;

/** Customer tracking links (ADR 0017): staff side (create, list, revoke) and the public view. */
export class TrackingService {
  constructor(private readonly pool: pg.Pool) {}

  async create(
    context: TrackingContext,
    transportId: string,
    expiresInDays: number | undefined,
    showPosition = false,
  ): Promise<CreatedTrackingLink> {
    const days = expiresInDays ?? DEFAULT_TRACKING_DAYS;
    if (!Number.isInteger(days) || days < 1 || days > MAX_TRACKING_DAYS) {
      throw new ValidationFailedError([
        {
          path: "expiresInDays",
          message: `must be a whole number from 1 to ${MAX_TRACKING_DAYS}`,
          code: "invalid_value",
        },
      ]);
    }
    const token = newCapabilityToken();
    return withTenant(this.pool, this.tenant(context), async ({ client }) => {
      const transport = await client.query<Row>(
        "SELECT status, number FROM transport WHERE id = $1",
        [transportId],
      );
      const status = transport.rows[0]?.["status"] as string | undefined;
      if (!status) throw new NotFoundException();
      if (status === "cancelled") {
        throw new ConflictException({
          statusCode: 409,
          code: "transport_closed",
          message: "A cancelled transport cannot get a tracking link.",
        });
      }
      const inserted = await client.query<Row>(
        `INSERT INTO tracking_link (organization_id, transport_id, token_hash, expires_at, created_by_user_id, show_position)
         VALUES ($1, $2, $3, now() + make_interval(days => $4), $5, $6) RETURNING id`,
        [
          context.organizationId,
          transportId,
          hashCapabilityToken(token),
          days,
          context.userId,
          showPosition,
        ],
      );
      const id = (inserted.rows[0] as Row)["id"] as string;
      const rows = await client.query<Row>(`${SELECT} WHERE l.id = $1`, [id]);
      const summary = summaryOf(rows.rows[0] ?? {});
      await this.audit(client, context, "tracking_link.created", id, {
        transportId,
        expiresAt: summary.expiresAt,
        showPosition,
      });
      const number = Number(transport.rows[0]?.["number"]);
      return { ...summary, token, reference: `LL-${String(number).padStart(6, "0")}` };
    });
  }

  async list(context: TrackingContext, transportId: string): Promise<TrackingLinkSummary[]> {
    return withTenant(this.pool, this.tenant(context), async ({ client }) => {
      const transport = await client.query("SELECT 1 FROM transport WHERE id = $1", [transportId]);
      if (transport.rowCount === 0) throw new NotFoundException();
      const rows = await client.query<Row>(
        `${SELECT} WHERE l.transport_id = $1 ORDER BY l.created_at DESC, l.id DESC`,
        [transportId],
      );
      return rows.rows.map(summaryOf);
    });
  }

  async revoke(context: TrackingContext, id: string): Promise<TrackingLinkSummary> {
    return withTenant(this.pool, this.tenant(context), async ({ client }) => {
      const found = await client.query("SELECT 1 FROM tracking_link WHERE id = $1", [id]);
      if (found.rowCount === 0) throw new NotFoundException();
      const result = await client.query(
        "UPDATE tracking_link SET revoked_at = now(), revoked_by_user_id = $2 WHERE id = $1 AND revoked_at IS NULL",
        [id, context.userId],
      );
      if (result.rowCount === 1) await this.audit(client, context, "tracking_link.revoked", id, {});
      const rows = await client.query<Row>(`${SELECT} WHERE l.id = $1`, [id]);
      return summaryOf(rows.rows[0] ?? {});
    });
  }

  /** The customer's view. Unknown tokens are 404, revoked or expired links 410. */
  async view(token: unknown): Promise<PublicTrackingView> {
    if (typeof token !== "string" || token.length < 20 || token.length > 200) {
      throw this.invalid();
    }
    const link = await withTenant(
      this.pool,
      { trackingTokenHash: hashCapabilityToken(token) },
      async ({ client }) => {
        const result = await client.query<Row>(
          "SELECT organization_id, transport_id, show_position, expires_at <= now() AS expired, revoked_at FROM tracking_link",
        );
        return result.rows[0];
      },
    );
    if (!link) throw this.invalid();
    if (link["revoked_at"] || link["expired"] === true) {
      throw new GoneException({
        statusCode: 410,
        code: link["revoked_at"] ? "tracking_link_revoked" : "tracking_link_expired",
        message: "This tracking link is no longer active.",
      });
    }
    const organizationId = link["organization_id"] as string;
    const transportId = link["transport_id"] as string;
    const showPosition = link["show_position"] === true;
    return withTenant(this.pool, { organizationId }, async ({ client }) => {
      const transport = await client.query<Row>(
        "SELECT number, status, customer_reference FROM transport WHERE id = $1",
        [transportId],
      );
      const row = transport.rows[0];
      if (!row) throw this.invalid();
      const stops = await client.query<Row>(
        `SELECT s.sequence, s.type, s.window_start, s.window_end, l.name, l.city, l.state, l.timezone
         FROM stop s JOIN location l ON l.id = s.location_id
         WHERE s.transport_id = $1 ORDER BY s.sequence`,
        [transportId],
      );
      const events = await client.query<Row>(
        "SELECT to_status, occurred_at FROM transport_event WHERE transport_id = $1 ORDER BY occurred_at, id",
        [transportId],
      );
      const documents = await client.query<Row>(
        `SELECT id, type, filename, content_type, size_bytes, shared_with_customer_at
         FROM document
         WHERE transport_id = $1 AND deleted_at IS NULL AND shared_with_customer_at IS NOT NULL
         ORDER BY shared_with_customer_at DESC, id DESC`,
        [transportId],
      );
      const status = row["status"] as string;
      let position: PublicTrackingView["position"] = null;
      if (showPosition && ON_THE_ROAD.includes(status)) {
        // Only a position whose driver agreed to a text that tells them the customer can see it.
        const found = await client.query<Row>(
          `SELECT p.latitude, p.longitude, p.recorded_at, p.accuracy_m
           FROM last_position p
           WHERE p.transport_id = $1
             AND EXISTS (
               SELECT 1 FROM driver_link dl
               JOIN driver_consent dc ON dc.driver_link_id = dl.id AND dc.organization_id = dl.organization_id
               WHERE dl.transport_id = p.transport_id AND dc.withdrawn_at IS NULL AND dc.text_version >= $2)`,
          [transportId, CUSTOMER_POSITION_CONSENT_VERSION],
        );
        const fix = found.rows[0];
        if (fix) {
          position = {
            latitude: Number(fix["latitude"]),
            longitude: Number(fix["longitude"]),
            recordedAt: (fix["recorded_at"] as Date).toISOString(),
            accuracyM: fix["accuracy_m"] === null ? null : Number(fix["accuracy_m"]),
          };
        }
      }
      return {
        reference: `LL-${String(Number(row["number"])).padStart(6, "0")}`,
        customerReference: row["customer_reference"] as string | null,
        status: row["status"] as string,
        stops: stops.rows.map((stop) => ({
          sequence: stop["sequence"] as number,
          type: stop["type"] as "pickup" | "delivery",
          placeName: stop["name"] as string,
          city: stop["city"] as string,
          state: stop["state"] as string,
          windowStart: (stop["window_start"] as Date).toISOString(),
          windowEnd: (stop["window_end"] as Date).toISOString(),
          timezone: stop["timezone"] as string,
        })),
        positionShared: showPosition,
        position,
        history: events.rows.map((event) => ({
          status: event["to_status"] as string,
          occurredAt: (event["occurred_at"] as Date).toISOString(),
        })),
        documents: documents.rows.map((file) => ({
          id: file["id"] as string,
          type: file["type"] as string,
          filename: file["filename"] as string,
          contentType: file["content_type"] as string,
          sizeBytes: Number(file["size_bytes"]),
          sharedAt: (file["shared_with_customer_at"] as Date).toISOString(),
        })),
      };
    });
  }

  private invalid(): NotFoundException {
    return new NotFoundException({
      statusCode: 404,
      code: "tracking_link_invalid",
      message: "This tracking link is not valid.",
    });
  }

  private tenant(context: TrackingContext) {
    return { organizationId: context.organizationId, userId: context.userId };
  }

  private async audit(
    client: pg.PoolClient,
    context: TrackingContext,
    action: string,
    entityId: string,
    changes: unknown,
  ): Promise<void> {
    await client.query(
      `INSERT INTO audit_log (organization_id, actor_type, actor_user_id, action, entity_type, entity_id, changes, request_id)
       VALUES ($1, 'user', $2, $3, 'tracking_link', $4, $5, $6)`,
      [
        context.organizationId,
        context.userId,
        action,
        entityId,
        JSON.stringify(changes),
        context.requestId ?? null,
      ],
    );
  }
}
