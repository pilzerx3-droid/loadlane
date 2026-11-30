import { ConflictException } from "@nestjs/common";
import type pg from "pg";
import type { ObjectStorage } from "../../platform/object-storage.ts";
import { ValidationFailedError } from "../../platform/validation.ts";
import type { MailService } from "../notifications/index.ts";
import { renderClaimPdf, type ClaimPdfImage } from "./claim-pdf.ts";
import { detentionClaimMail } from "./detention-mail-templates.ts";
import type { ClaimDetail, DetentionContext, DetentionService } from "./detention-service.ts";

/** The PDF of a claim and its e-mailing. The PDF is drawn from the frozen snapshot, so it never changes. */
export class DetentionClaimService {
  constructor(
    private readonly detention: DetentionService,
    private readonly mail: MailService,
    private readonly storage?: ObjectStorage,
  ) {}

  async pdf(
    context: DetentionContext,
    claimId: string,
  ): Promise<{ filename: string; bytes: Uint8Array; claim: ClaimDetail }> {
    const claim = await this.detention.claim(context, claimId);
    const issuer = await this.mail.senderName(context);
    const images: ClaimPdfImage[] = [];
    if (this.storage) {
      for (const document of claim.snapshot.documents.slice(0, 6)) {
        const type =
          document.contentType === "image/jpeg"
            ? "jpg"
            : document.contentType === "image/png"
              ? "png"
              : undefined;
        if (!type) continue;
        try {
          const stored = await this.storage.get(document.storageKey);
          images.push({ filename: document.filename, type, bytes: stored.body });
        } catch {
          // A file that cannot be read is listed but not shown.
        }
      }
    }
    const bytes = await renderClaimPdf({
      issuer,
      claimId: claim.id,
      status: claim.status,
      createdAt: claim.snapshot.createdAt,
      snapshot: claim.snapshot,
      positions: claim.snapshot.positions,
      documents: claim.snapshot.documents,
      images,
    });
    const safe = claim.reference.replace(/[^A-Za-z0-9-]/g, "");
    return { filename: `detention-claim-${safe}.pdf`, bytes, claim };
  }

  /** Mails the claim with its PDF. A draft becomes sent when the mail goes out; a later resend changes nothing else. */
  async send(
    context: DetentionContext,
    claimId: string,
    recipient?: string,
  ): Promise<{ recipient: string; status: "sent" | "failed"; claim: ClaimDetail }> {
    this.mail.assertConfigured();
    const { filename, bytes, claim } = await this.pdf(context, claimId);
    if (claim.status === "paid" || claim.status === "written_off") {
      throw new ConflictException({
        statusCode: 409,
        code: "claim_closed",
        message: "This claim is closed and cannot be sent again.",
      });
    }
    const to = recipient ?? claim.snapshot.billingEmail;
    if (!to) {
      throw new ValidationFailedError([
        {
          path: "recipient",
          message: "the customer has no billing address; enter one",
          code: "required",
        },
      ]);
    }
    const content = detentionClaimMail({
      senderName: await this.mail.senderName(context),
      customerName: claim.customerName,
      reference: claim.reference,
      facilityName: claim.facilityName,
      amountCents: claim.amountCents,
    });
    const outcome = await this.mail.send(context, {
      kind: "detention_claim",
      relatedId: claim.id,
      message: {
        to,
        subject: content.subject,
        text: content.text,
        attachments: [{ filename, content: Buffer.from(bytes), contentType: "application/pdf" }],
      },
    });
    await this.detention.withClaim(context, async (client: pg.PoolClient) => {
      await client.query(
        `INSERT INTO detention_claim_event (organization_id, claim_id, kind, recipient, actor_user_id)
         VALUES ($1, $2, $3, $4, $5)`,
        [
          context.organizationId,
          claim.id,
          outcome.status === "sent" ? "email_sent" : "email_failed",
          to,
          context.userId,
        ],
      );
      if (outcome.status === "sent" && claim.status === "draft") {
        await this.detention.changeStatus(client, context, claim.id, "sent", null, to);
      }
    });
    return {
      recipient: to,
      status: outcome.status,
      claim: await this.detention.claim(context, claim.id),
    };
  }
}
