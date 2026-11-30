import { withTenant } from "@loadlane/db";
import type pg from "pg";
import type { MailService } from "../notifications/index.ts";
import { evaluateStop, loadStopContexts } from "./detention-core.ts";
import {
  detentionApproachingMail,
  detentionStartedMail,
  detentionSummaryMail,
} from "./detention-mail-templates.ts";
import { transportReference } from "./detention-core.ts";

export interface NoticeRun {
  organizations: number;
  mails: number;
}

/** Minutes before the end of the free time that the "approaching" mail goes out. */
export const APPROACHING_MINUTES = 30;

/**
 * Mails the broker or shipper about waiting time (ADR 0026): 30 minutes before the free time ends,
 * when detention starts and after departure. Each mail goes out once per stop. Without a mail server,
 * or without an address for the customer, nothing is sent and nothing is marked as sent.
 */
export class DetentionNoticeService {
  constructor(
    private readonly pool: pg.Pool,
    private readonly mail: MailService,
  ) {}

  async runOnce(now = new Date()): Promise<NoticeRun> {
    const report: NoticeRun = { organizations: 0, mails: 0 };
    if (!this.mail.configured) return report;
    const organizations = await withTenant(
      this.pool,
      { retentionJob: true },
      async ({ client }) => {
        const result = await client.query<{ id: string }>(
          "SELECT id FROM organization WHERE deleted_at IS NULL AND 'detention' = ANY(enabled_modules) ORDER BY id",
        );
        return result.rows.map((row) => row.id);
      },
    );
    for (const organizationId of organizations) {
      report.organizations += 1;
      report.mails += await this.runOrganization(organizationId, now);
    }
    return report;
  }

  private async runOrganization(organizationId: string, now: Date): Promise<number> {
    const prepared = await withTenant(this.pool, { organizationId }, async ({ client }) => {
      const sender = await client.query<{ user_id: string }>(
        "SELECT user_id FROM membership WHERE status = 'active' ORDER BY created_at LIMIT 1",
      );
      const ids = await client.query<{ id: string }>(
        `SELECT s.id FROM stop s
         WHERE EXISTS (SELECT 1 FROM stop_event e WHERE e.stop_id = s.id AND e.type = 'arrived')
           AND (NOT EXISTS (SELECT 1 FROM stop_event e WHERE e.stop_id = s.id AND e.type = 'departed')
                OR EXISTS (SELECT 1 FROM stop_event e WHERE e.stop_id = s.id AND e.type = 'departed'
                           AND e.occurred_at > now() - interval '24 hours'))
         LIMIT 300`,
      );
      const contexts = await loadStopContexts(
        client,
        ids.rows.map((row) => row.id),
      );
      const sent = await client.query<{ stop_id: string; kind: string }>(
        "SELECT stop_id, kind FROM detention_notice_sent WHERE stop_id = ANY($1::uuid[])",
        [contexts.map((item) => item.stopId)],
      );
      return {
        userId: sender.rows[0]?.user_id,
        contexts,
        sent: new Set(sent.rows.map((row) => `${row.stop_id}:${row.kind}`)),
      };
    });
    if (!prepared.userId) return 0;
    const context = { organizationId, userId: prepared.userId };
    const senderName = await this.mail.senderName(context);
    let mails = 0;

    for (const item of prepared.contexts) {
      const result = evaluateStop(item, now);
      if (!result.arrivedAt || !result.freeTimeEndsAt) continue;
      const done = (kind: string) => prepared.sent.has(`${item.stopId}:${kind}`);
      const facts = {
        senderName,
        customerName: item.customer.name,
        reference: transportReference(item.transport.number),
        facilityName: item.facility.name,
        facilityCity: item.facility.city,
        facilityState: item.facility.state,
        timeZone: item.facility.timezone,
        arrivedAt: result.arrivedAt,
        freeTimeEndsAt: result.freeTimeEndsAt,
        freeTimeMinutes: item.rules.freeTimeMinutes,
        hourlyRateCents: item.rules.hourlyRateCents,
      };

      let kind: "approaching" | "started" | "summary" | undefined;
      let content;
      if (result.status === "in_progress") {
        const remainingMs = new Date(result.freeTimeEndsAt).getTime() - now.getTime();
        if (remainingMs <= 0 && !done("started")) {
          kind = "started";
          content = detentionStartedMail(facts);
        } else if (
          remainingMs > 0 &&
          remainingMs <= APPROACHING_MINUTES * 60_000 &&
          !done("approaching")
        ) {
          kind = "approaching";
          content = detentionApproachingMail(facts);
        }
      } else if (result.status === "completed" && result.billableMinutes > 0 && !done("summary")) {
        kind = "summary";
        content = detentionSummaryMail({
          ...facts,
          departedAt: result.departedAt ?? result.arrivedAt,
          waitedMinutes: result.waitedMinutes,
          billableMinutes: result.billableMinutes,
          amountCents: result.amountCents,
        });
      }
      if (!kind || !content || !item.billingEmail) continue;

      const outcome = await this.mail.send(context, {
        kind: "detention_notice",
        relatedId: item.stopId,
        message: { to: item.billingEmail, subject: content.subject, text: content.text },
      });
      // A failed mail is tried again on the next run.
      if (outcome.status !== "sent") continue;
      mails += 1;
      await withTenant(this.pool, { organizationId }, async ({ client }) => {
        // When detention has already started, the earlier warning is no longer needed.
        const kinds = kind === "started" ? ["started", "approaching"] : [kind];
        for (const value of kinds) {
          await client.query(
            `INSERT INTO detention_notice_sent (organization_id, stop_id, kind) VALUES ($1, $2, $3)
             ON CONFLICT (stop_id, kind) DO NOTHING`,
            [organizationId, item.stopId, value],
          );
        }
      });
    }
    return mails;
  }
}
