import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  StreamableFile,
} from "@nestjs/common";
import { toCsv } from "@loadlane/shared";
import type { Response } from "express";
import type { z } from "zod";
import { RequirePermissions } from "../../platform/access.ts";
import { idParamSchema } from "../../platform/directory-http.ts";
import { ApiRoute } from "../../platform/openapi.ts";
import { requireTenant, type TenantRequest } from "../../platform/request-context.ts";
import { ZodPipe } from "../../platform/validation.ts";
import {
  claimCreateSchema,
  claimSendSchema,
  claimListQuerySchema,
  claimStatusSchema,
  driverBodySchema,
  driverPatchSchema,
  eventBodySchema,
  facilityPatchSchema,
  kpiQuerySchema,
  looseResponse,
  termsBodySchema,
} from "./detention.schemas.ts";
import type { DetentionClaimService } from "./detention-claim-service.ts";
import type { DetentionContext, DetentionService } from "./detention-service.ts";
import { DETENTION_CLAIM_SERVICE, DETENTION_SERVICE } from "./tokens.ts";

function contextOf(request: TenantRequest & { id?: unknown }): DetentionContext {
  const { auth, tenant } = requireTenant(request);
  return {
    organizationId: tenant.organizationId,
    userId: auth.user.id,
    requestId: typeof request.id === "string" ? request.id : undefined,
  };
}

const idParam = () => new ZodPipe(idParamSchema);

/** Loadlane Detention for dispatchers and owners (ADR 0026). Every route needs the module to be on. */
@Controller("v1/detention")
export class DetentionController {
  constructor(
    @Inject(DETENTION_SERVICE) private readonly service: DetentionService,
    @Inject(DETENTION_CLAIM_SERVICE) private readonly claimDocuments: DetentionClaimService,
  ) {}

  @Get("board")
  @RequirePermissions("detention:read")
  @ApiRoute({
    summary:
      "Stops that are waiting, expected soon or just finished, with the clock and the amount so far",
    response: looseResponse,
  })
  board(@Req() request: TenantRequest) {
    return this.service.board(contextOf(request));
  }

  @Get("kpis")
  @RequirePermissions("detention:read")
  @ApiRoute({
    summary: "Detention hours, billed and paid amounts, collection rate and the worst facilities",
    response: looseResponse,
    query: kpiQuerySchema,
  })
  kpis(
    @Req() request: TenantRequest,
    @Query(new ZodPipe(kpiQuerySchema)) query: z.output<typeof kpiQuerySchema>,
  ) {
    const to = query.to ? new Date(query.to) : new Date();
    const from = query.from ? new Date(query.from) : new Date(to.getTime() - 30 * 86_400_000);
    return this.service.kpis(contextOf(request), from, to);
  }

  @Get("transports/:id")
  @RequirePermissions("detention:read")
  @ApiRoute({
    summary: "The stops of one transport with the waiting clock and claim of each",
    response: looseResponse,
  })
  transportStops(@Req() request: TenantRequest, @Param("id", idParam()) id: string) {
    return this.service.transportStops(contextOf(request), id);
  }

  @Get("stops/:id")
  @RequirePermissions("detention:read")
  @ApiRoute({
    summary: "One stop with its events, rules, clock and claim",
    response: looseResponse,
  })
  stop(@Req() request: TenantRequest, @Param("id", idParam()) id: string) {
    return this.service.stop(contextOf(request), id);
  }

  @Post("stops/:id/events")
  @HttpCode(201)
  @RequirePermissions("detention:manage")
  @ApiRoute({
    summary:
      "Record or correct an event of a stop as a dispatcher. The newest dispatcher entry of a type counts.",
    body: eventBodySchema,
    response: looseResponse,
    status: 201,
  })
  recordEvent(
    @Req() request: TenantRequest,
    @Param("id", idParam()) id: string,
    @Body(new ZodPipe(eventBodySchema)) body: z.output<typeof eventBodySchema>,
  ) {
    return this.service.recordEvent(contextOf(request), id, {
      type: body.type,
      occurredAt: new Date(body.occurredAt),
      note: body.note,
    });
  }

  // ---- drivers, terms, facilities --------------------------------------------------------------

  @Get("drivers")
  @RequirePermissions("detention:read")
  @ApiRoute({ summary: "The organization's drivers", response: looseResponse })
  drivers(@Req() request: TenantRequest) {
    return this.service.listDrivers(contextOf(request));
  }

  @Post("drivers")
  @HttpCode(201)
  @RequirePermissions("detention:manage")
  @ApiRoute({
    summary: "Add a driver",
    body: driverBodySchema,
    response: looseResponse,
    status: 201,
  })
  createDriver(
    @Req() request: TenantRequest,
    @Body(new ZodPipe(driverBodySchema)) body: z.output<typeof driverBodySchema>,
  ) {
    return this.service.createDriver(contextOf(request), body);
  }

  @Patch("drivers/:id")
  @RequirePermissions("detention:manage")
  @ApiRoute({
    summary: "Change a driver, or archive one",
    body: driverPatchSchema,
    response: looseResponse,
  })
  updateDriver(
    @Req() request: TenantRequest,
    @Param("id", idParam()) id: string,
    @Body(new ZodPipe(driverPatchSchema)) body: z.output<typeof driverPatchSchema>,
  ) {
    return this.service.updateDriver(contextOf(request), id, body);
  }

  @Get("terms")
  @RequirePermissions("detention:read")
  @ApiRoute({
    summary: "What each customer (and facility) has agreed: free time, rate, rounding, rules",
    response: looseResponse,
  })
  terms(@Req() request: TenantRequest) {
    return this.service.listTerms(contextOf(request));
  }

  @Put("terms")
  @HttpCode(200)
  @RequirePermissions("detention:manage")
  @ApiRoute({
    summary: "Set the terms of a customer, or of one facility of that customer",
    body: termsBodySchema,
    response: looseResponse,
  })
  putTerms(
    @Req() request: TenantRequest,
    @Body(new ZodPipe(termsBodySchema)) body: z.output<typeof termsBodySchema>,
  ) {
    return this.service.putTerms(contextOf(request), body);
  }

  @Delete("terms/:id")
  @HttpCode(200)
  @RequirePermissions("detention:manage")
  @ApiRoute({ summary: "Remove a set of terms: the defaults apply again", response: looseResponse })
  async deleteTerms(
    @Req() request: TenantRequest,
    @Param("id", idParam()) id: string,
  ): Promise<{ deleted: true }> {
    await this.service.deleteTerms(contextOf(request), id);
    return { deleted: true };
  }

  @Get("facilities")
  @RequirePermissions("detention:read")
  @ApiRoute({
    summary: "Facilities with their geofence radius and facility free time",
    response: looseResponse,
  })
  facilities(@Req() request: TenantRequest) {
    return this.service.listFacilities(contextOf(request));
  }

  @Patch("facilities/:id")
  @HttpCode(200)
  @RequirePermissions("detention:manage")
  @ApiRoute({
    summary: "Set the geofence radius and the free time of a facility",
    body: facilityPatchSchema,
    response: looseResponse,
  })
  async updateFacility(
    @Req() request: TenantRequest,
    @Param("id", idParam()) id: string,
    @Body(new ZodPipe(facilityPatchSchema)) body: z.output<typeof facilityPatchSchema>,
  ): Promise<{ saved: true }> {
    await this.service.updateFacility(contextOf(request), id, body);
    return { saved: true };
  }

  // ---- claims ----------------------------------------------------------------------------------

  @Get("claims")
  @RequirePermissions("detention:read")
  @ApiRoute({
    summary: "Claims, newest first",
    response: looseResponse,
    query: claimListQuerySchema,
  })
  claims(
    @Req() request: TenantRequest,
    @Query(new ZodPipe(claimListQuerySchema)) query: z.output<typeof claimListQuerySchema>,
  ) {
    return this.service.listClaims(contextOf(request), query.status);
  }

  @Post("claims")
  @HttpCode(201)
  @RequirePermissions("detention:manage")
  @ApiRoute({
    summary:
      "Make a claim for a finished stop. The calculation is frozen into the claim and never changes.",
    body: claimCreateSchema,
    response: looseResponse,
    status: 201,
  })
  createClaim(
    @Req() request: TenantRequest,
    @Body(new ZodPipe(claimCreateSchema)) body: z.output<typeof claimCreateSchema>,
  ) {
    return this.service.createClaim(contextOf(request), body.stopId);
  }

  @Get("claims-export")
  @RequirePermissions("detention:read")
  @ApiRoute({
    summary:
      "The claims (newest 200, optionally one status) as a CSV file for accounting: reference, customer, facility, minutes, amount in dollars, status, dates.",
    response: looseResponse,
    query: claimListQuerySchema,
  })
  async claimsCsv(
    @Req() request: TenantRequest,
    @Query(new ZodPipe(claimListQuerySchema)) query: z.output<typeof claimListQuerySchema>,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const { items } = await this.service.listClaims(contextOf(request), query.status);
    const csv = toCsv(
      [
        "Reference",
        "Customer",
        "Facility",
        "Billable minutes",
        "Amount (USD)",
        "Status",
        "Created (UTC)",
        "Status changed (UTC)",
      ],
      items.map((claim) => [
        claim.reference,
        claim.customerName,
        claim.facilityName,
        claim.billableMinutes,
        (claim.amountCents / 100).toFixed(2),
        claim.status,
        claim.createdAt,
        claim.statusChangedAt,
      ]),
    );
    response.setHeader("Content-Type", "text/csv; charset=utf-8");
    response.setHeader("Content-Disposition", 'attachment; filename="detention-claims.csv"');
    return new StreamableFile(Buffer.from(csv, "utf8"));
  }

  @Get("claims/:id")
  @RequirePermissions("detention:read")
  @ApiRoute({
    summary: "One claim with its frozen calculation and history",
    response: looseResponse,
  })
  claim(@Req() request: TenantRequest, @Param("id", idParam()) id: string) {
    return this.service.claim(contextOf(request), id);
  }

  @Post("claims/:id/status")
  @HttpCode(200)
  @RequirePermissions("detention:manage")
  @ApiRoute({
    summary: "Move a claim to approved, disputed, paid or written off",
    body: claimStatusSchema,
    response: looseResponse,
  })
  claimStatus(
    @Req() request: TenantRequest,
    @Param("id", idParam()) id: string,
    @Body(new ZodPipe(claimStatusSchema)) body: z.output<typeof claimStatusSchema>,
  ) {
    return this.service.setClaimStatus(contextOf(request), id, body.status, body.note);
  }

  @Get("claims/:id/pdf")
  @RequirePermissions("detention:read")
  @ApiRoute({
    summary:
      "The claim as a PDF: timeline, how the time was counted, the amount, a map of geofence and GPS points, photos.",
    response: looseResponse,
  })
  async pdf(
    @Req() request: TenantRequest,
    @Param("id", idParam()) id: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const { filename, bytes } = await this.claimDocuments.pdf(contextOf(request), id);
    response.setHeader("Content-Type", "application/pdf");
    response.setHeader("Content-Disposition", `inline; filename="${filename}"`);
    return new StreamableFile(bytes);
  }

  @Post("claims/:id/send")
  @HttpCode(200)
  @RequirePermissions("detention:manage")
  @ApiRoute({
    summary:
      "E-mail the claim with its PDF to the customer's billing address, or to `recipient`. A draft becomes sent.",
    body: claimSendSchema,
    response: looseResponse,
  })
  send(
    @Req() request: TenantRequest,
    @Param("id", idParam()) id: string,
    @Body(new ZodPipe(claimSendSchema)) body: z.output<typeof claimSendSchema>,
  ) {
    return this.claimDocuments.send(contextOf(request), id, body.recipient);
  }
}
