import { Body, Controller, Get, HttpCode, Inject, Put, Req } from "@nestjs/common";
import { z } from "zod";
import { RequirePermissions } from "../../platform/access.ts";
import { ApiRoute } from "../../platform/openapi.ts";
import { requireTenant, type TenantRequest } from "../../platform/request-context.ts";
import { ZodPipe } from "../../platform/validation.ts";
import type { DetentionAutomationService } from "./detention-automation-service.ts";
import { DETENTION_AUTOMATION_SERVICE } from "./tokens.ts";

const bodySchema = z.strictObject({
  autoDetentionClaims: z
    .boolean()
    .describe("Make a draft claim automatically when a truck leaves with billable waiting time"),
});
const response = z.looseObject({});

/** What Loadlane may do by itself for this organization (ADR 0027). Everything is off until switched on. */
@Controller("v1/automation")
export class DetentionAutomationController {
  constructor(
    @Inject(DETENTION_AUTOMATION_SERVICE) private readonly automation: DetentionAutomationService,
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
  @ApiRoute({ summary: "The automation switches of this organization", response })
  get(@Req() request: TenantRequest) {
    return this.automation.settings(this.context(request));
  }

  @Put()
  @HttpCode(200)
  @RequirePermissions("detention:manage")
  @ApiRoute({
    summary: "Switch automatic draft claims on or off. Automatic claims are always drafts.",
    body: bodySchema,
    response,
  })
  save(
    @Req() request: TenantRequest,
    @Body(new ZodPipe(bodySchema)) body: z.output<typeof bodySchema>,
  ) {
    return this.automation.save(this.context(request), body);
  }
}
