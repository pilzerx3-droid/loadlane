import { Body, Controller, Get, Headers, HttpCode, Inject, Post } from "@nestjs/common";
import { ApiHeader } from "@nestjs/swagger";
import type { z } from "zod";
import { Public } from "../../platform/access.ts";
import { ApiRoute } from "../../platform/openapi.ts";
import { ZodPipe } from "../../platform/validation.ts";
import { DRIVER_ACCESS_SERVICE, type DriverAccessService } from "../driver-link/index.ts";
import { driverEventBodySchema, looseResponse } from "./detention.schemas.ts";
import type { DetentionDriverService } from "./detention-driver-service.ts";
import { DETENTION_DRIVER_SERVICE } from "./tokens.ts";

const TOKEN_HEADER = "x-driver-token";
const tokenHeader = ApiHeader({
  name: "X-Driver-Token",
  required: true,
  description: "The secret token of a Driver Link. It is the only credential.",
});

/** The driver's side of Detention. Public in the sense of ADR 0010: the link token is checked on every call. */
@Controller("v1/driver/detention")
export class DetentionDriverController {
  constructor(
    @Inject(DETENTION_DRIVER_SERVICE) private readonly service: DetentionDriverService,
    @Inject(DRIVER_ACCESS_SERVICE) private readonly access: DriverAccessService,
  ) {}

  @Get()
  @Public()
  @tokenHeader
  @ApiRoute({
    summary: "The stops of the job with their clock, geofence and the buttons that make sense next",
    response: looseResponse,
  })
  async view(@Headers(TOKEN_HEADER) token: unknown) {
    return this.service.view(await this.access.resolve(token));
  }

  @Post("events")
  @HttpCode(200)
  @Public()
  @tokenHeader
  @ApiRoute({
    summary:
      "Record arrival, check-in, docking, loading or departure. A position is kept only if the driver agreed to share one.",
    body: driverEventBodySchema,
    response: looseResponse,
  })
  async record(
    @Headers(TOKEN_HEADER) token: unknown,
    @Body(new ZodPipe(driverEventBodySchema)) body: z.output<typeof driverEventBodySchema>,
  ) {
    const grant = await this.access.resolve(token);
    return this.service.record(grant, {
      stopId: body.stopId,
      type: body.type,
      source: body.source,
      occurredAt: new Date(body.occurredAt),
      latitude: body.latitude,
      longitude: body.longitude,
      accuracyM: body.accuracyM,
    });
  }
}
