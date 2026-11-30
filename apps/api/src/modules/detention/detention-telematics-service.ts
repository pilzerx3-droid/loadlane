import { NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { decryptSecret, encryptSecret, withTenant } from "@loadlane/db";
import type pg from "pg";
import {
  TelematicsError,
  type FeedPosition,
  type TelematicsFeed,
  type TelematicsRegion,
} from "../../platform/telematics.ts";
import { assertDetentionEnabled } from "./detention-core.ts";
import type { DetentionContext } from "./detention-service.ts";

type Row = Record<string, unknown>;

export const TELEMATICS_PROVIDER = "samsara";

export interface TelematicsStatus {
  provider: string;
  connected: boolean;
  region: TelematicsRegion | null;
  enabled: boolean;
  lastPolledAt: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
}

export interface PollResult {
  /** Positions the provider sent. */
  fetched: number;
  /** Positions stored (registered trucks only, at most one a minute per truck). */
  stored: number;
  /** Positions of trucks that are not registered in Loadlane: dropped at once, never stored. */
  ignored: number;
  error: string | null;
}

export interface TelematicsRun {
  organizations: number;
  stored: number;
}

/** Positions of one truck are kept at most this often. A truck moving shows up every 5 seconds or so. */
const MIN_SPACING_MS = 60_000;
const MAX_PAGES = 10;
const POLL_EVERY_MS = 15_000;

/**
 * Collects truck positions from the carrier's telematics provider with the carrier's own token
 * (ADR 0029, stage 2). Loadlane reads the provider directly, so the carrier is not in the data path.
 * Only trucks registered in Loadlane are stored; everything else is dropped on arrival. The token is
 * stored encrypted and never shown again.
 */
export class DetentionTelematicsService {
  constructor(
    private readonly pool: pg.Pool,
    private readonly feed: TelematicsFeed,
    private readonly key: Buffer | undefined,
  ) {}

  private inside<T>(context: DetentionContext, fn: (client: pg.PoolClient) => Promise<T>) {
    return withTenant(
      this.pool,
      { organizationId: context.organizationId, userId: context.userId },
      async ({ client }) => {
        await assertDetentionEnabled(client);
        return fn(client);
      },
    );
  }

  async status(context: DetentionContext): Promise<TelematicsStatus> {
    return this.inside(context, async (client) => {
      const row = await client.query<Row>(
        `SELECT region, enabled, last_polled_at, last_error, last_error_at FROM telematics_connection
         WHERE provider = $1`,
        [TELEMATICS_PROVIDER],
      );
      const found = row.rows[0];
      return {
        provider: TELEMATICS_PROVIDER,
        connected: found !== undefined,
        region: (found?.["region"] as TelematicsRegion | undefined) ?? null,
        enabled: found ? (found["enabled"] as boolean) : false,
        lastPolledAt: found?.["last_polled_at"]
          ? (found["last_polled_at"] as Date).toISOString()
          : null,
        lastError: (found?.["last_error"] as string | null | undefined) ?? null,
        lastErrorAt: found?.["last_error_at"]
          ? (found["last_error_at"] as Date).toISOString()
          : null,
      };
    });
  }

  async save(
    context: DetentionContext,
    input: { region: TelematicsRegion; token?: string | undefined; enabled?: boolean | undefined },
  ): Promise<TelematicsStatus> {
    if (this.key === undefined || this.key.length === 0) {
      throw new ServiceUnavailableException({
        statusCode: 503,
        code: "encryption_not_configured",
        message: "Storing a provider token needs WEBHOOK_ENCRYPTION_KEY on this server.",
      });
    }
    const key = this.key;
    await this.inside(context, async (client) => {
      const existing = await client.query(
        "SELECT 1 FROM telematics_connection WHERE provider = $1",
        [TELEMATICS_PROVIDER],
      );
      if (existing.rowCount === 0) {
        if (!input.token) {
          throw new NotFoundException({
            statusCode: 404,
            code: "token_required",
            message: "Enter the provider token to connect.",
          });
        }
        await client.query(
          `INSERT INTO telematics_connection (organization_id, provider, region, token_encrypted, enabled, created_by_user_id)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            context.organizationId,
            TELEMATICS_PROVIDER,
            input.region,
            encryptSecret(input.token, key),
            input.enabled ?? true,
            context.userId,
          ],
        );
      } else {
        // A new token starts the feed from its beginning; a changed region does too.
        await client.query(
          `UPDATE telematics_connection SET region = $2,
                  token_encrypted = COALESCE($3, token_encrypted),
                  cursor = CASE WHEN $3::text IS NOT NULL OR region <> $2 THEN NULL ELSE cursor END,
                  enabled = COALESCE($4, enabled), updated_at = now()
           WHERE provider = $1`,
          [
            TELEMATICS_PROVIDER,
            input.region,
            input.token ? encryptSecret(input.token, key) : null,
            input.enabled ?? null,
          ],
        );
      }
      // The token itself never appears in an audit entry.
      await client.query(
        `INSERT INTO audit_log (organization_id, actor_type, actor_user_id, action, entity_type, changes, request_id)
         VALUES ($1, 'user', $2, 'telematics_connection.saved', 'organization', $3, $4)`,
        [
          context.organizationId,
          context.userId,
          JSON.stringify({
            provider: TELEMATICS_PROVIDER,
            region: input.region,
            tokenChanged: Boolean(input.token),
            enabled: input.enabled ?? null,
          }),
          context.requestId ?? null,
        ],
      );
    });
    return this.status(context);
  }

  /** One run for the person's own organization, right now ("Check now"). */
  async pollNow(context: DetentionContext, now = new Date()): Promise<PollResult> {
    await this.inside(context, () => Promise.resolve()); // the module must be switched on
    return (
      (await this.pollOrganization(context.organizationId, now, true)) ?? {
        fetched: 0,
        stored: 0,
        ignored: 0,
        error: "No active connection. Connect a provider first.",
      }
    );
  }

  /** One pass over every organization with an enabled connection. Safe to run again at any time. */
  async runOnce(now = new Date()): Promise<TelematicsRun> {
    const report: TelematicsRun = { organizations: 0, stored: 0 };
    if (this.key === undefined || this.key.length === 0) return report;
    const organizations = await withTenant(
      this.pool,
      { retentionJob: true },
      async ({ client }) => {
        const result = await client.query<{ id: string }>(
          `SELECT id FROM organization WHERE deleted_at IS NULL AND 'detention' = ANY(enabled_modules) ORDER BY id`,
        );
        return result.rows.map((row) => row.id);
      },
    );
    for (const organizationId of organizations) {
      const result = await this.pollOrganization(organizationId, now, false);
      if (result === null) continue;
      report.organizations += 1;
      report.stored += result.stored;
    }
    return report;
  }

  private async pollOrganization(
    organizationId: string,
    now: Date,
    force: boolean,
  ): Promise<PollResult | null> {
    const key = this.key;
    if (key === undefined || key.length === 0) {
      return { fetched: 0, stored: 0, ignored: 0, error: "encryption_not_configured" };
    }
    // 1. What to ask for: the connection and the trucks we care about (a short transaction).
    const prepared = await withTenant(this.pool, { organizationId }, async ({ client }) => {
      const connection = await client.query<Row>(
        `SELECT id, region, token_encrypted, cursor, enabled, last_polled_at FROM telematics_connection
         WHERE provider = $1`,
        [TELEMATICS_PROVIDER],
      );
      const row = connection.rows[0];
      if (!row || row["enabled"] !== true) return null;
      const last = row["last_polled_at"] as Date | null;
      if (!force && last && now.getTime() - last.getTime() < POLL_EVERY_MS) return null;
      const vehicles = await client.query<{ id: string; external_id: string; newest: Date | null }>(
        `SELECT v.id, v.external_id, (SELECT max(p.recorded_at) FROM telematics_position p WHERE p.vehicle_id = v.id) AS newest
         FROM telematics_vehicle v WHERE v.provider = $1 AND v.archived_at IS NULL`,
        [TELEMATICS_PROVIDER],
      );
      return {
        connectionId: row["id"] as string,
        region: row["region"] as TelematicsRegion,
        token: decryptSecret(row["token_encrypted"] as string, key),
        cursor: (row["cursor"] as string | null) ?? null,
        vehicles: new Map(
          vehicles.rows.map((vehicle) => [
            vehicle.external_id,
            { id: vehicle.id, newest: vehicle.newest },
          ]),
        ),
      };
    });
    if (!prepared) return null;

    // 2. Ask the provider, outside any transaction.
    const result: PollResult = { fetched: 0, stored: 0, ignored: 0, error: null };
    const wanted: { vehicleId: string; position: FeedPosition }[] = [];
    let cursor = prepared.cursor;
    const newest = new Map<string, number>();
    try {
      if (prepared.vehicles.size > 0) {
        for (let page = 0; page < MAX_PAGES; page++) {
          const feed = await this.feed.read({
            token: prepared.token,
            region: prepared.region,
            cursor,
          });
          if (feed.endCursor !== "") cursor = feed.endCursor;
          result.fetched += feed.positions.length;
          for (const position of feed.positions) {
            const vehicle = prepared.vehicles.get(position.vehicleId);
            if (!vehicle) {
              result.ignored += 1;
              continue;
            }
            if (position.recordedAt.getTime() > now.getTime() + 5 * 60_000) continue;
            const previous = newest.get(vehicle.id) ?? vehicle.newest?.getTime() ?? -Infinity;
            if (position.recordedAt.getTime() - previous < MIN_SPACING_MS) continue;
            newest.set(vehicle.id, position.recordedAt.getTime());
            wanted.push({ vehicleId: vehicle.id, position });
          }
          if (!feed.hasNextPage) break;
        }
      }
    } catch (error) {
      result.error =
        error instanceof TelematicsError ? error.message : "The provider could not be read.";
    }

    // 3. Store what arrived and remember where we stopped (a short transaction).
    await withTenant(this.pool, { organizationId }, async ({ client }) => {
      for (const item of wanted) {
        const inserted = await client.query(
          `INSERT INTO telematics_position (organization_id, vehicle_id, recorded_at, received_at, latitude, longitude, connection_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (vehicle_id, recorded_at) DO NOTHING`,
          [
            organizationId,
            item.vehicleId,
            item.position.recordedAt,
            now,
            item.position.latitude,
            item.position.longitude,
            prepared.connectionId,
          ],
        );
        result.stored += inserted.rowCount ?? 0;
      }
      await client.query(
        `UPDATE telematics_connection SET cursor = $2, last_polled_at = $3,
                last_error = $4, last_error_at = CASE WHEN $4::text IS NULL THEN last_error_at ELSE $3 END
         WHERE id = $1`,
        [prepared.connectionId, cursor, now, result.error ? result.error.slice(0, 300) : null],
      );
    });
    return result;
  }
}
