import { ConflictException } from "@nestjs/common";
import { withTenant } from "@loadlane/db";
import type pg from "pg";
import { assertDetentionEnabled, evaluateStop, loadStopContexts } from "./detention-core.ts";
import type { DetentionContext, DetentionService } from "./detention-service.ts";

export interface AutomationSettings {
  autoDetentionClaims: boolean;
  updatedAt: string | null;
}

export interface AutomationRun {
  organizations: number;
  claimsCreated: number;
}

/** A stop is looked at for this long after the truck left; older stops are left to people. */
const LOOKBACK_HOURS = 72;
const PER_ORGANIZATION = 50;

/**
 * What Loadlane does by itself for Detention (ADR 0027). Today one switch: make a DRAFT claim when a
 * truck has left a stop with billable waiting time. It never sends a claim, never changes a status and
 * never touches a stop a person already claimed. Every automatic claim says so in its history and in the
 * audit log. Off by default, per organization.
 */
export class DetentionAutomationService {
  constructor(
    private readonly pool: pg.Pool,
    private readonly detention: DetentionService,
  ) {}

  async settings(context: DetentionContext): Promise<AutomationSettings> {
    return withTenant(
      this.pool,
      { organizationId: context.organizationId, userId: context.userId },
      async ({ client }) => {
        await assertDetentionEnabled(client);
        const row = await client.query<{ auto_detention_claims: boolean; updated_at: Date }>(
          "SELECT auto_detention_claims, updated_at FROM automation_setting",
        );
        const found = row.rows[0];
        return {
          autoDetentionClaims: found?.auto_detention_claims ?? false,
          updatedAt: found ? found.updated_at.toISOString() : null,
        };
      },
    );
  }

  async save(
    context: DetentionContext,
    input: { autoDetentionClaims: boolean },
  ): Promise<AutomationSettings> {
    await withTenant(
      this.pool,
      { organizationId: context.organizationId, userId: context.userId },
      async ({ client }) => {
        await assertDetentionEnabled(client);
        await client.query(
          `INSERT INTO automation_setting (organization_id, auto_detention_claims, updated_by_user_id)
           VALUES ($1, $2, $3)
           ON CONFLICT (organization_id) DO UPDATE
             SET auto_detention_claims = EXCLUDED.auto_detention_claims,
                 updated_by_user_id = EXCLUDED.updated_by_user_id, updated_at = now()`,
          [context.organizationId, input.autoDetentionClaims, context.userId],
        );
        await client.query(
          `INSERT INTO audit_log (organization_id, actor_type, actor_user_id, action, entity_type, changes, request_id)
           VALUES ($1, 'user', $2, 'automation.changed', 'organization', $3, $4)`,
          [
            context.organizationId,
            context.userId,
            JSON.stringify({ autoDetentionClaims: input.autoDetentionClaims }),
            context.requestId ?? null,
          ],
        );
      },
    );
    return this.settings(context);
  }

  /** One pass over all organizations that switched the automation on. Safe to run again at any time. */
  async runOnce(now = new Date()): Promise<AutomationRun> {
    const report: AutomationRun = { organizations: 0, claimsCreated: 0 };
    const organizations = await withTenant(
      this.pool,
      { retentionJob: true },
      async ({ client }) => {
        const result = await client.query<{ id: string }>(
          `SELECT id FROM organization
           WHERE deleted_at IS NULL AND 'detention' = ANY(enabled_modules) ORDER BY id`,
        );
        return result.rows.map((row) => row.id);
      },
    );
    for (const organizationId of organizations) {
      // The setting is tenant data: it is read inside the organization's own context.
      const on = await withTenant(this.pool, { organizationId }, async ({ client }) => {
        const row = await client.query<{ auto_detention_claims: boolean }>(
          "SELECT auto_detention_claims FROM automation_setting",
        );
        return row.rows[0]?.auto_detention_claims === true;
      });
      if (!on) continue;
      report.organizations += 1;
      report.claimsCreated += await this.runOrganization(organizationId, now);
    }
    return report;
  }

  private async runOrganization(organizationId: string, now: Date): Promise<number> {
    const prepared = await withTenant(this.pool, { organizationId }, async ({ client }) => {
      // The claim is made on behalf of the longest-standing active member, as the notice mails are.
      const member = await client.query<{ user_id: string }>(
        "SELECT user_id FROM membership WHERE status = 'active' ORDER BY created_at LIMIT 1",
      );
      const ids = await client.query<{ id: string }>(
        `SELECT DISTINCT e.stop_id AS id FROM stop_event e
         WHERE e.type = 'departed' AND e.occurred_at > $1
           AND NOT EXISTS (SELECT 1 FROM detention_claim c WHERE c.stop_id = e.stop_id)
         LIMIT ${PER_ORGANIZATION}`,
        [new Date(now.getTime() - LOOKBACK_HOURS * 3_600_000)],
      );
      const contexts = await loadStopContexts(
        client,
        ids.rows.map((row) => row.id),
      );
      return { userId: member.rows[0]?.user_id, contexts };
    });
    if (!prepared.userId) return 0;
    let created = 0;
    for (const item of prepared.contexts) {
      const result = evaluateStop(item, now);
      if (
        result.status !== "completed" ||
        result.issues.length > 0 ||
        result.billableMinutes <= 0
      ) {
        continue;
      }
      try {
        await this.detention.createClaim(
          { organizationId, userId: prepared.userId },
          item.stopId,
          now,
          true,
        );
        created += 1;
      } catch (error) {
        // Someone made the claim in the meantime, or the rules changed: nothing to do.
        if (!(error instanceof ConflictException)) {
          console.error(
            "Automatic claim failed:",
            error instanceof Error ? error.message : String(error),
          );
        }
      }
    }
    return created;
  }
}
