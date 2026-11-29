import { withTenant } from "@loadlane/db";
import { ALERT_LABELS, type AlertCondition } from "@loadlane/shared";
import type pg from "pg";
import { alertDigestMail } from "./mail-templates.ts";
import type { MailService } from "./mail-service.ts";

export interface AlertMailContext {
  organizationId: string;
  userId: string;
  requestId?: string | undefined;
}

export interface AlertMailSettings {
  /** null until someone sets an address. */
  recipient: string | null;
  enabled: boolean;
  /** Whether this server can send mail at all. When false nothing is sent whatever the setting says. */
  mailConfigured: boolean;
}

export interface AlertMailRun {
  organizations: number;
  mails: number;
  alerts: number;
}

/** What the digest needs from the transport module: the current alerts of one organization. */
export interface AlertSource {
  alerts(context: { organizationId: string; userId: string }): Promise<{
    items: { id: string; reference: string; customerName: string; conditions: AlertCondition[] }[];
  }>;
}

type Row = Record<string, unknown>;

/**
 * Mails the people who run operations about new transport alerts (ADR 0023). One digest per
 * organization and run, to one configured address. A condition is mailed once per transport; the
 * mail is logged on behalf of the person who last changed the setting. Without a mail server nothing
 * is sent and nothing is claimed.
 */
export class AlertMailService {
  constructor(
    private readonly pool: pg.Pool,
    private readonly mail: MailService,
    private readonly source: AlertSource,
  ) {}

  async get(context: AlertMailContext): Promise<AlertMailSettings> {
    return withTenant(this.pool, this.tenant(context), async ({ client }) => {
      const result = await client.query<Row>(
        "SELECT recipient, enabled FROM alert_mail_setting WHERE organization_id = $1",
        [context.organizationId],
      );
      const row = result.rows[0];
      return {
        recipient: (row?.["recipient"] as string | undefined) ?? null,
        enabled: row ? row["enabled"] === true : false,
        mailConfigured: this.mail.configured,
      };
    });
  }

  async put(
    context: AlertMailContext,
    input: { recipient: string; enabled: boolean },
  ): Promise<AlertMailSettings> {
    await withTenant(this.pool, this.tenant(context), async ({ client }) => {
      await client.query(
        `INSERT INTO alert_mail_setting (organization_id, recipient, enabled, updated_by_user_id)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (organization_id) DO UPDATE SET
           recipient = EXCLUDED.recipient, enabled = EXCLUDED.enabled,
           updated_by_user_id = EXCLUDED.updated_by_user_id, updated_at = now()`,
        [context.organizationId, input.recipient, input.enabled, context.userId],
      );
      // The address is not written to the audit entry: it can be a person's mailbox.
      await client.query(
        `INSERT INTO audit_log (organization_id, actor_type, actor_user_id, action, entity_type, entity_id, changes, request_id)
         VALUES ($1, 'user', $2, 'alert_mail.updated', 'organization', $1, $3, $4)`,
        [
          context.organizationId,
          context.userId,
          JSON.stringify({ enabled: input.enabled }),
          context.requestId ?? null,
        ],
      );
    });
    return this.get(context);
  }

  /** One pass over all organizations that switched alert mail on. Safe to call at any time. */
  async runOnce(): Promise<AlertMailRun> {
    const report: AlertMailRun = { organizations: 0, mails: 0, alerts: 0 };
    if (!this.mail.configured) return report;
    const organizations = await withTenant(
      this.pool,
      { retentionJob: true },
      async ({ client }) => {
        const result = await client.query<{ id: string }>(
          "SELECT id FROM organization WHERE deleted_at IS NULL ORDER BY id",
        );
        return result.rows.map((row) => row.id);
      },
    );
    for (const organizationId of organizations) {
      const setting = await withTenant(this.pool, { organizationId }, async ({ client }) => {
        const result = await client.query<Row>(
          "SELECT recipient, enabled, updated_by_user_id FROM alert_mail_setting",
        );
        return result.rows[0];
      });
      if (!setting || setting["enabled"] !== true) continue;
      report.organizations += 1;
      const context = { organizationId, userId: setting["updated_by_user_id"] as string };
      const { items } = await this.source.alerts(context);
      const already = await withTenant(this.pool, { organizationId }, async ({ client }) => {
        const result = await client.query<{ transport_id: string; condition: string }>(
          "SELECT transport_id, condition FROM alert_mail_sent",
        );
        return new Set(result.rows.map((row) => `${row.transport_id}:${row.condition}`));
      });
      const fresh = items
        .map((item) => ({
          item,
          conditions: item.conditions.filter((c) => !already.has(`${item.id}:${c}`)),
        }))
        .filter((entry) => entry.conditions.length > 0);
      if (fresh.length === 0) continue;
      const content = alertDigestMail({
        senderName: await this.mail.senderName(context),
        alertsUrl: `${this.mail.appUrl}/alerts`,
        items: fresh.map(({ item, conditions }) => ({
          reference: item.reference,
          customerName: item.customerName,
          conditions: conditions.map((c) => ALERT_LABELS[c]),
        })),
      });
      const outcome = await this.mail.send(context, {
        kind: "alert",
        message: {
          to: setting["recipient"] as string,
          subject: content.subject,
          text: content.text,
        },
      });
      // A failed mail is tried again on the next run: nothing is marked as sent.
      if (outcome.status !== "sent") continue;
      report.mails += 1;
      report.alerts += fresh.reduce((total, entry) => total + entry.conditions.length, 0);
      await withTenant(this.pool, { organizationId }, async ({ client }) => {
        for (const { item, conditions } of fresh) {
          for (const condition of conditions) {
            await client.query(
              `INSERT INTO alert_mail_sent (organization_id, transport_id, condition)
               VALUES ($1, $2, $3) ON CONFLICT (transport_id, condition) DO NOTHING`,
              [organizationId, item.id, condition],
            );
          }
        }
      });
    }
    return report;
  }

  private tenant(context: AlertMailContext) {
    return { organizationId: context.organizationId, userId: context.userId };
  }
}
