import { Body, Controller, Get, HttpCode, Inject, Put, Req } from "@nestjs/common";
import { z } from "zod";
import { RequirePermissions } from "../../platform/access.ts";
import { ApiRoute } from "../../platform/openapi.ts";
import { requireTenant, type TenantRequest } from "../../platform/request-context.ts";
import { ZodPipe } from "../../platform/validation.ts";
import type { AlertMailService, AlertMailSettings } from "./alert-mail-service.ts";
import { ALERT_MAIL_SERVICE } from "./tokens.ts";

const settingsSchema = z.object({
  recipient: z.string().nullable(),
  enabled: z.boolean(),
  mailConfigured: z
    .boolean()
    .describe("False when this server has no mail server set up: nothing is sent then"),
});
const updateSchema = z.strictObject({
  recipient: z.email().max(254),
  enabled: z.boolean(),
});

function contextOf(request: TenantRequest & { id?: unknown }) {
  const { auth, tenant } = requireTenant(request);
  return {
    organizationId: tenant.organizationId,
    userId: auth.user.id,
    requestId: typeof request.id === "string" ? request.id : undefined,
  };
}

/** Where alert mail goes (ADR 0023). */
@Controller("v1/alert-mail")
export class AlertMailController {
  constructor(@Inject(ALERT_MAIL_SERVICE) private readonly service: AlertMailService) {}

  @Get()
  @RequirePermissions("integration:manage")
  @ApiRoute({
    summary: "The address that receives mail about new transport alerts, and whether it is on",
    response: settingsSchema,
  })
  get(@Req() request: TenantRequest): Promise<AlertMailSettings> {
    return this.service.get(contextOf(request));
  }

  @Put()
  @HttpCode(200)
  @RequirePermissions("integration:manage")
  @ApiRoute({
    summary: "Set the address for alert mail and switch it on or off",
    response: settingsSchema,
  })
  put(
    @Req() request: TenantRequest,
    @Body(new ZodPipe(updateSchema)) body: z.output<typeof updateSchema>,
  ): Promise<AlertMailSettings> {
    return this.service.put(contextOf(request), body);
  }
}
