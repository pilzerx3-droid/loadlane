import { Body, Controller, Get, HttpCode, Inject, Post, Put, Req } from "@nestjs/common";
import { z } from "zod";
import { RequirePermissions } from "../../platform/access.ts";
import { ApiRoute } from "../../platform/openapi.ts";
import { requireTenant, type TenantRequest } from "../../platform/request-context.ts";
import { ZodPipe } from "../../platform/validation.ts";
import type { DetentionTelematicsService } from "./detention-telematics-service.ts";
import { DETENTION_TELEMATICS_SERVICE } from "./tokens.ts";

const response = z.looseObject({});

const saveSchema = z.strictObject({
  region: z.enum(["us", "eu", "ca"]).describe("The provider's region of your account"),
  token: z
    .string()
    .trim()
    .min(10)
    .max(500)
    .optional()
    .describe(
      "The provider's API token with permission to read vehicle statistics. Never shown again.",
    ),
  enabled: z.boolean().optional(),
});

/** The carrier's telematics provider account that Loadlane reads directly (ADR 0029, stage 2). */
@Controller("v1/detention/telematics")
export class DetentionTelematicsController {
  constructor(
    @Inject(DETENTION_TELEMATICS_SERVICE) private readonly telematics: DetentionTelematicsService,
  ) {}

  private context(request: TenantRequest & { id?: unknown }) {
    const { auth, tenant } = requireTenant(request);
    return {
      organizationId: tenant.organizationId,
      userId: auth.user.id,
      requestId: typeof request.id === "string" ? request.id : undefined,
    };
  }

  @Get()
  @RequirePermissions("detention:read")
  @ApiRoute({
    summary: "State of the telematics connection. The token is never returned.",
    response,
  })
  status(@Req() request: TenantRequest) {
    return this.telematics.status(this.context(request));
  }

  @Put()
  @HttpCode(200)
  @RequirePermissions("detention:manage")
  @ApiRoute({
    summary:
      "Connect or change the Samsara account Loadlane reads positions from. The token is stored encrypted. Answers 503 encryption_not_configured without WEBHOOK_ENCRYPTION_KEY.",
    body: saveSchema,
    response,
  })
  save(
    @Req() request: TenantRequest,
    @Body(new ZodPipe(saveSchema)) body: z.output<typeof saveSchema>,
  ) {
    return this.telematics.save(this.context(request), body);
  }

  @Post("poll")
  @HttpCode(200)
  @RequirePermissions("detention:manage")
  @ApiRoute({
    summary:
      "Read the provider now and say how many positions arrived, were stored and were ignored",
    response,
  })
  poll(@Req() request: TenantRequest) {
    return this.telematics.pollNow(this.context(request));
  }
}
