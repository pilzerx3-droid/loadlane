import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
} from "@nestjs/common";
import { ApiHeader } from "@nestjs/swagger";
import type { z } from "zod";
import { Public, RequirePermissions } from "../../platform/access.ts";
import { idParamSchema } from "../../platform/directory-http.ts";
import { ApiRoute } from "../../platform/openapi.ts";
import { requireTenant, type TenantRequest } from "../../platform/request-context.ts";
import { ZodPipe } from "../../platform/validation.ts";
import {
  awardSchema,
  awardedSchema,
  carrierBidSchema,
  carrierOfferSchema,
  createTenderSchema,
  createdTenderSchema,
  inviteSchema,
  invitationMailSchema,
  invitedSchema,
  manualBidSchema,
  tenderDetailSchema,
  tenderListQuerySchema,
  tenderListSchema,
  type CarrierOffer,
  type CreatedTender,
  type TenderDetail,
  type TenderList,
} from "./spot.schemas.ts";
import type { SpotCarrierService } from "./spot-carrier-service.ts";
import type { SpotService } from "./spot-service.ts";
import { replyRequestSchema, type SpotReplyReader } from "./spot-reply-reader.ts";
import { SPOT_CARRIER_SERVICE, SPOT_REPLY_READER, SPOT_SERVICE } from "./tokens.ts";
import { z as zod } from "zod";

const replyDraftResponse = zod.looseObject({});
import {
  MAIL_SERVICE,
  spotAwardMail,
  spotBidReceivedMail,
  spotInvitationMail,
  usDate,
  type MailService,
} from "../notifications/index.ts";

function contextOf(request: TenantRequest & { id?: unknown }) {
  const { auth, tenant } = requireTenant(request);
  return {
    organizationId: tenant.organizationId,
    userId: auth.user.id,
    requestId: typeof request.id === "string" ? request.id : undefined,
  };
}

@Controller("v1/spot-tenders")
export class SpotController {
  constructor(
    @Inject(SPOT_SERVICE) private readonly service: SpotService,
    @Inject(MAIL_SERVICE) private readonly mail: MailService,
    @Inject(SPOT_REPLY_READER) private readonly reader: SpotReplyReader,
  ) {}

  /** E-mails each carrier its link. A carrier without a contact address is skipped, never guessed. */
  private async mailInvitations(
    context: ReturnType<typeof contextOf>,
    tender: TenderDetail,
    links: { carrierId: string; token: string }[],
  ): Promise<z.output<typeof invitationMailSchema>[]> {
    const contacts = await this.service.carrierContacts(
      context,
      links.map((link) => link.carrierId),
    );
    const senderName = await this.mail.senderName(context);
    const results: z.output<typeof invitationMailSchema>[] = [];
    for (const link of links) {
      const contact = contacts.get(link.carrierId);
      if (!contact?.email) {
        results.push({
          carrierId: link.carrierId,
          status: "skipped",
          errorCode: "no_contact_email",
        });
        continue;
      }
      const content = spotInvitationMail({
        senderName,
        carrierName: contact.name,
        reference: tender.transport.reference,
        origin: tender.origin,
        destination: tender.destination,
        deadline: usDate(tender.responseDeadline),
        link: `${this.mail.appUrl}/s/${link.token}`,
      });
      const outcome = await this.mail.send(context, {
        kind: "spot_invitation",
        relatedId: tender.id,
        message: { to: contact.email, ...content },
      });
      results.push({ carrierId: link.carrierId, ...outcome });
    }
    return results;
  }

  @Get()
  @RequirePermissions("spot:read")
  @ApiRoute({
    summary: "Spot freight offers, newest first",
    response: tenderListSchema,
    query: tenderListQuerySchema,
  })
  list(
    @Req() request: TenantRequest,
    @Query(new ZodPipe(tenderListQuerySchema)) query: z.output<typeof tenderListQuerySchema>,
  ): Promise<TenderList> {
    return this.service.list(contextOf(request), query);
  }

  @Post()
  @HttpCode(201)
  @RequirePermissions("spot:manage")
  @ApiRoute({
    summary:
      "Offer a transport to chosen carriers. The response contains one secret link token per carrier, shown once.",
    body: createTenderSchema,
    response: createdTenderSchema,
    status: 201,
  })
  async create(
    @Req() request: TenantRequest,
    @Body(new ZodPipe(createTenderSchema)) body: z.output<typeof createTenderSchema>,
  ): Promise<CreatedTender> {
    const context = contextOf(request);
    // Saving a new carrier is a carrier action: it needs its own permission on top of spot:manage.
    if (
      body.newCarriers.length > 0 &&
      !requireTenant(request).tenant.permissions.has("carrier:manage")
    ) {
      throw new ForbiddenException({
        statusCode: 403,
        code: "forbidden",
        message: "Your roles do not allow adding carriers.",
      });
    }
    if (body.sendEmail) this.mail.assertConfigured();
    const created = await this.service.create(context, body);
    if (!body.sendEmail) return created;
    return { ...created, mail: await this.mailInvitations(context, created, created.links) };
  }

  @Get(":id")
  @RequirePermissions("spot:read")
  @ApiRoute({
    summary: "One offer with its lane, invitations and every bid, cheapest first",
    response: tenderDetailSchema,
  })
  get(
    @Req() request: TenantRequest,
    @Param("id", new ZodPipe(idParamSchema)) id: string,
  ): Promise<TenderDetail> {
    return this.service.get(contextOf(request), id);
  }

  @Post(":id/invitations")
  @HttpCode(201)
  @RequirePermissions("spot:manage")
  @ApiRoute({
    summary: "Invite one more carrier. The link token is in the response only.",
    body: inviteSchema,
    response: invitedSchema,
    status: 201,
  })
  async invite(
    @Req() request: TenantRequest,
    @Param("id", new ZodPipe(idParamSchema)) id: string,
    @Body(new ZodPipe(inviteSchema)) body: z.output<typeof inviteSchema>,
  ) {
    const context = contextOf(request);
    if (body.sendEmail) this.mail.assertConfigured();
    const invited = await this.service.invite(context, id, body.carrierId, body.inviteDays);
    if (!body.sendEmail) return invited;
    const tender = await this.service.get(context, id);
    const [mail] = await this.mailInvitations(context, tender, [
      { carrierId: invited.carrierId, token: invited.token },
    ]);
    return mail ? { ...invited, mail } : invited;
  }

  @Post(":id/bids")
  @HttpCode(201)
  @RequirePermissions("spot:manage")
  @ApiRoute({
    summary:
      "Enter a price a carrier gave you by phone or e-mail. It replaces that carrier's earlier bid.",
    body: manualBidSchema,
    response: tenderDetailSchema,
    status: 201,
  })
  enterBid(
    @Req() request: TenantRequest,
    @Param("id", new ZodPipe(idParamSchema)) id: string,
    @Body(new ZodPipe(manualBidSchema)) body: z.output<typeof manualBidSchema>,
  ): Promise<TenderDetail> {
    return this.service.enterBid(
      contextOf(request),
      id,
      body.carrierId,
      body.priceCents,
      body.note,
    );
  }

  @Post(":id/read-reply")
  @HttpCode(200)
  @RequirePermissions("spot:manage")
  @ApiRoute({
    summary:
      "Read a carrier's e-mail reply with AI into a bid draft: which invited carrier, a total price in US dollars, a note. Saves nothing; enter the bid with POST :id/bids. Answers 503 ai_not_configured without an AI key.",
    body: replyRequestSchema,
    response: replyDraftResponse,
  })
  readReply(
    @Req() request: TenantRequest,
    @Param("id", new ZodPipe(idParamSchema)) id: string,
    @Body(new ZodPipe(replyRequestSchema)) body: z.output<typeof replyRequestSchema>,
  ) {
    return this.reader.read(contextOf(request), id, body.text);
  }

  @Post(":id/award")
  @HttpCode(200)
  @RequirePermissions("spot:manage")
  @ApiRoute({
    summary:
      "Award a bid. The carrier is set on the transport, which becomes assigned; other bids are rejected. Always your decision.",
    body: awardSchema,
    response: awardedSchema,
  })
  async award(
    @Req() request: TenantRequest,
    @Param("id", new ZodPipe(idParamSchema)) id: string,
    @Body(new ZodPipe(awardSchema)) body: z.output<typeof awardSchema>,
  ): Promise<TenderDetail & { mail?: z.output<typeof invitationMailSchema>[] }> {
    const context = contextOf(request);
    if (body.notifyCarriers) this.mail.assertConfigured(); // fail before anything is awarded
    const awarded = await this.service.award(context, id, body.bidId, body.note);
    if (!body.notifyCarriers) return awarded;
    // Every invited carrier hears the outcome. The mail names no price and no other carrier.
    const senderName = await this.mail.senderName(context);
    const mail: z.output<typeof invitationMailSchema>[] = [];
    for (const recipient of await this.service.awardRecipients(context, id)) {
      if (!recipient.email) {
        mail.push({
          carrierId: recipient.carrierId,
          status: "skipped",
          errorCode: "no_contact_email",
        });
        continue;
      }
      const content = spotAwardMail({
        senderName,
        carrierName: recipient.name,
        reference: awarded.transport.reference,
        origin: awarded.origin,
        destination: awarded.destination,
        selected: recipient.selected,
      });
      const outcome = await this.mail.send(context, {
        kind: "spot_award",
        relatedId: awarded.id,
        message: { to: recipient.email, ...content },
      });
      mail.push({ carrierId: recipient.carrierId, ...outcome });
    }
    return { ...awarded, mail };
  }

  @Post(":id/cancel")
  @HttpCode(200)
  @RequirePermissions("spot:manage")
  @ApiRoute({
    summary: "Cancel an open offer. Open bids are rejected.",
    response: tenderDetailSchema,
  })
  cancel(
    @Req() request: TenantRequest,
    @Param("id", new ZodPipe(idParamSchema)) id: string,
  ): Promise<TenderDetail> {
    return this.service.cancel(contextOf(request), id);
  }
}

const tokenHeader = ApiHeader({
  name: "X-Spot-Token",
  required: true,
  description:
    "The secret token of an invitation link. It is the only credential; never accepted in a URL.",
});

/** What an invited carrier does through its link. Public in the sense of ADR 0010; the token is checked on every call. */
@Controller("v1/spot")
export class SpotCarrierController {
  constructor(
    @Inject(SPOT_CARRIER_SERVICE) private readonly service: SpotCarrierService,
    @Inject(MAIL_SERVICE) private readonly mail: MailService,
  ) {}

  @Get("offer")
  @Public()
  @tokenHeader
  @ApiRoute({
    summary:
      "The offer behind the link: lane, windows, deadline and your own bid. Never the customer or other bids.",
    response: carrierOfferSchema,
  })
  offer(@Headers("x-spot-token") token: unknown): Promise<CarrierOffer> {
    return this.service.offer(token);
  }

  @Post("bid")
  @HttpCode(200)
  @Public()
  @tokenHeader
  @ApiRoute({
    summary:
      "Send a price. It replaces your earlier bid. Refused after the deadline or when the offer is closed.",
    body: carrierBidSchema,
    response: carrierOfferSchema,
  })
  async bid(
    @Headers("x-spot-token") token: unknown,
    @Body(new ZodPipe(carrierBidSchema)) body: z.output<typeof carrierBidSchema>,
  ): Promise<CarrierOffer> {
    const offer = await this.service.submit(token, body.priceCents, body.note);
    await this.tellDispatcher(token);
    return offer;
  }

  /**
   * Tells whoever created the offer that a bid arrived (price included: it goes to the shipper
   * only). Best effort: a missing mail setup or a failed send never fails the carrier's bid.
   */
  private async tellDispatcher(token: unknown): Promise<void> {
    if (!this.mail.configured) return;
    try {
      const notice = await this.service.bidNotice(token);
      if (!notice) return;
      const content = spotBidReceivedMail({
        reference: notice.reference,
        origin: notice.origin,
        destination: notice.destination,
        carrierName: notice.carrierName,
        price: `$${(notice.priceCents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
        link: `${this.mail.appUrl}/spot/${notice.tenderId}`,
      });
      await this.mail.send(
        { organizationId: notice.organizationId, userId: notice.creatorUserId },
        {
          kind: "spot_bid_received",
          relatedId: notice.tenderId,
          message: { to: notice.creatorEmail, ...content },
        },
      );
    } catch {
      // The bid itself is stored; the notice is a convenience.
    }
  }

  @Post("bid/withdraw")
  @HttpCode(200)
  @Public()
  @tokenHeader
  @ApiRoute({ summary: "Withdraw your current bid", response: carrierOfferSchema })
  withdraw(@Headers("x-spot-token") token: unknown): Promise<CarrierOffer> {
    return this.service.withdraw(token);
  }
}
