import { Body, Controller, HttpCode, Inject, Post, Req } from "@nestjs/common";
import type { z } from "zod";
import { RequirePermissions } from "../../platform/access.ts";
import { ApiRoute } from "../../platform/openapi.ts";
import { requireTenant, type TenantRequest } from "../../platform/request-context.ts";
import { ZodPipe } from "../../platform/validation.ts";
import { intakeRequestSchema, type TransportIntake } from "./intake.ts";
import { TRANSPORT_INTAKE } from "./tokens.ts";
import { z as zod } from "zod";

const draftResponse = zod.looseObject({});

/** Reads an order text into a draft transport (ADR 0027). Nothing is saved: a person reviews and creates it. */
@Controller("v1/intake")
export class IntakeController {
  constructor(@Inject(TRANSPORT_INTAKE) private readonly intake: TransportIntake) {}

  @Post("transport")
  @HttpCode(200)
  @RequirePermissions("transport:manage")
  @ApiRoute({
    summary:
      "Read an order text with AI into a draft transport. Matches customer and places to your saved ones, lists what is missing, and saves nothing. Answers 503 ai_not_configured without an AI key.",
    body: intakeRequestSchema,
    response: draftResponse,
  })
  read(
    @Req() request: TenantRequest & { id?: unknown },
    @Body(new ZodPipe(intakeRequestSchema)) body: z.output<typeof intakeRequestSchema>,
  ) {
    const { auth, tenant } = requireTenant(request);
    return this.intake.read(
      {
        organizationId: tenant.organizationId,
        userId: auth.user.id,
        requestId: typeof request.id === "string" ? request.id : undefined,
      },
      body.text,
    );
  }
}
