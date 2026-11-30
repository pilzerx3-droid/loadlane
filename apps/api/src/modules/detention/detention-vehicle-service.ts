import { ConflictException, NotFoundException } from "@nestjs/common";
import { withTenant } from "@loadlane/db";
import type pg from "pg";
import { assertDetentionEnabled } from "./detention-core.ts";
import type { DetentionContext } from "./detention-service.ts";

type Row = Record<string, unknown>;

export interface VehicleRow {
  id: string;
  name: string;
  provider: string;
  externalId: string;
  archived: boolean;
  /** Positions received so far and the time of the newest one. Nothing is shown that was not received. */
  positionCount: number;
  lastPositionAt: string | null;
}

function vehicleRow(row: Row): VehicleRow {
  const last = row["last_position_at"] as Date | null;
  return {
    id: row["id"] as string,
    name: row["name"] as string,
    provider: row["provider"] as string,
    externalId: row["external_id"] as string,
    archived: row["archived_at"] !== null,
    positionCount: Number(row["position_count"] ?? 0),
    lastPositionAt: last ? last.toISOString() : null,
  };
}

const SELECT = `SELECT v.id, v.name, v.provider, v.external_id, v.archived_at,
  (SELECT count(*) FROM telematics_position p WHERE p.vehicle_id = v.id) AS position_count,
  (SELECT max(p.recorded_at) FROM telematics_position p WHERE p.vehicle_id = v.id) AS last_position_at
  FROM telematics_vehicle v`;

/**
 * Trucks whose own unit sends positions (ADR 0029): register a truck, and say which truck carries a
 * transport. The positions themselves arrive through the integration API with an API key.
 */
export class DetentionVehicleService {
  constructor(private readonly pool: pg.Pool) {}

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

  private async audit(
    client: pg.PoolClient,
    context: DetentionContext,
    action: string,
    entityId: string,
    changes: unknown,
  ): Promise<void> {
    await client.query(
      `INSERT INTO audit_log (organization_id, actor_type, actor_user_id, action, entity_type, entity_id, changes, request_id)
       VALUES ($1, 'user', $2, $3, 'telematics_vehicle', $4, $5, $6)`,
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

  async list(context: DetentionContext): Promise<{ items: VehicleRow[] }> {
    return this.inside(context, async (client) => {
      const rows = await client.query<Row>(
        `${SELECT} ORDER BY v.archived_at IS NOT NULL, v.name LIMIT 500`,
      );
      return { items: rows.rows.map(vehicleRow) };
    });
  }

  async create(
    context: DetentionContext,
    input: { name: string; provider: string; externalId: string },
  ): Promise<VehicleRow> {
    return this.inside(context, async (client) => {
      const inserted = await client
        .query<{ id: string }>(
          `INSERT INTO telematics_vehicle (organization_id, name, provider, external_id, created_by_user_id)
           VALUES ($1, $2, $3, $4, $5) RETURNING id`,
          [context.organizationId, input.name, input.provider, input.externalId, context.userId],
        )
        .catch((error: unknown) => {
          if ((error as { code?: string }).code === "23505") {
            throw new ConflictException({
              statusCode: 409,
              code: "vehicle_exists",
              message: "This vehicle id is already registered for that source system.",
            });
          }
          throw error;
        });
      const id = inserted.rows[0]?.id as string;
      await this.audit(client, context, "telematics_vehicle.created", id, {
        provider: input.provider,
      });
      const row = await client.query<Row>(`${SELECT} WHERE v.id = $1`, [id]);
      return vehicleRow(row.rows[0] as Row);
    });
  }

  async update(
    context: DetentionContext,
    id: string,
    patch: { name?: string | undefined; archived?: boolean | undefined },
  ): Promise<VehicleRow> {
    return this.inside(context, async (client) => {
      const updated = await client.query(
        `UPDATE telematics_vehicle SET name = COALESCE($2, name),
                archived_at = CASE WHEN $3::boolean IS NULL THEN archived_at
                                   WHEN $3::boolean THEN COALESCE(archived_at, now()) ELSE NULL END
         WHERE id = $1`,
        [id, patch.name ?? null, patch.archived ?? null],
      );
      if (updated.rowCount === 0) throw new NotFoundException();
      await this.audit(client, context, "telematics_vehicle.updated", id, patch);
      const row = await client.query<Row>(`${SELECT} WHERE v.id = $1`, [id]);
      return vehicleRow(row.rows[0] as Row);
    });
  }

  /** Says which truck carries the transport. Choosing another truck replaces the earlier choice. */
  async assign(
    context: DetentionContext,
    transportId: string,
    vehicleId: string,
  ): Promise<{ vehicle: { id: string; name: string } }> {
    return this.inside(context, async (client) => {
      const transport = await client.query("SELECT 1 FROM transport WHERE id = $1", [transportId]);
      if (transport.rowCount === 0) throw new NotFoundException();
      const vehicle = await client.query<{ id: string; name: string; archived_at: Date | null }>(
        "SELECT id, name, archived_at FROM telematics_vehicle WHERE id = $1",
        [vehicleId],
      );
      const found = vehicle.rows[0];
      if (!found) throw new NotFoundException();
      if (found.archived_at) {
        throw new ConflictException({
          statusCode: 409,
          code: "vehicle_archived",
          message: "This vehicle is archived. Restore it first.",
        });
      }
      await client.query(
        `INSERT INTO transport_vehicle (transport_id, organization_id, vehicle_id, assigned_by_user_id)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (transport_id) DO UPDATE
           SET vehicle_id = EXCLUDED.vehicle_id, assigned_by_user_id = EXCLUDED.assigned_by_user_id,
               assigned_at = now()`,
        [transportId, context.organizationId, vehicleId, context.userId],
      );
      await this.audit(client, context, "transport.vehicle_assigned", vehicleId, { transportId });
      return { vehicle: { id: found.id, name: found.name } };
    });
  }
}
