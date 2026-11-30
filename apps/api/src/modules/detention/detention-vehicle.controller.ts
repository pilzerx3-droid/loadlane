import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Req,
} from "@nestjs/common";
import { z } from "zod";
import { RequirePermissions } from "../../platform/access.ts";
import { idParamSchema } from "../../platform/directory-http.ts";
import { ApiRoute } from "../../platform/openapi.ts";
import { requireTenant, type TenantRequest } from "../../platform/request-context.ts";
import { ZodPipe } from "../../platform/validation.ts";
import type { DetentionVehicleService } from "./detention-vehicle-service.ts";
import { DETENTION_VEHICLE_SERVICE } from "./tokens.ts";

const response = z.looseObject({});

const createSchema = z.strictObject({
  name: z.string().trim().min(1).max(80).describe("What you call the truck, for example Truck 114"),
  provider: z
    .string()
    .regex(/^[a-z0-9][a-z0-9_-]{0,39}$/)
    .describe("Short lowercase name of the source system, for example samsara"),
  externalId: z.string().trim().min(1).max(120).describe("The vehicle id in that system"),
});
const patchSchema = z.strictObject({
  name: z.string().trim().min(1).max(80).optional(),
  archived: z.boolean().optional(),
});
const assignSchema = z.strictObject({ vehicleId: z.uuid() });

/** Trucks with their own unit and the truck of a transport (ADR 0029). */
@Controller("v1/detention")
export class DetentionVehicleController {
  constructor(
    @Inject(DETENTION_VEHICLE_SERVICE) private readonly vehicles: DetentionVehicleService,
  ) {}

  private context(request: TenantRequest & { id?: unknown }) {
    const { auth, tenant } = requireTenant(request);
    return {
      organizationId: tenant.organizationId,
      userId: auth.user.id,
      requestId: typeof request.id === "string" ? request.id : undefined,
    };
  }

  @Get("vehicles")
  @RequirePermissions("detention:read")
  @ApiRoute({ summary: "Registered trucks with their position counts", response })
  list(@Req() request: TenantRequest) {
    return this.vehicles.list(this.context(request));
  }

  @Post("vehicles")
  @HttpCode(201)
  @RequirePermissions("detention:manage")
  @ApiRoute({
    summary: "Register a truck so its unit's positions can be accepted",
    body: createSchema,
    response,
    status: 201,
  })
  create(
    @Req() request: TenantRequest,
    @Body(new ZodPipe(createSchema)) body: z.output<typeof createSchema>,
  ) {
    return this.vehicles.create(this.context(request), body);
  }

  @Patch("vehicles/:id")
  @RequirePermissions("detention:manage")
  @ApiRoute({ summary: "Rename or archive a truck", body: patchSchema, response })
  update(
    @Req() request: TenantRequest,
    @Param("id", new ZodPipe(idParamSchema)) id: string,
    @Body(new ZodPipe(patchSchema)) body: z.output<typeof patchSchema>,
  ) {
    return this.vehicles.update(this.context(request), id, body);
  }

  @Put("transports/:id/vehicle")
  @HttpCode(200)
  @RequirePermissions("detention:manage")
  @ApiRoute({
    summary: "Say which truck carries this transport; its unit's positions then back up the times",
    body: assignSchema,
    response,
  })
  assign(
    @Req() request: TenantRequest,
    @Param("id", new ZodPipe(idParamSchema)) id: string,
    @Body(new ZodPipe(assignSchema)) body: z.output<typeof assignSchema>,
  ) {
    return this.vehicles.assign(this.context(request), id, body.vehicleId);
  }
}
