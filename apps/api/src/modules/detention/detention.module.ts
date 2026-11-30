import { Module } from "@nestjs/common";
import type pg from "pg";
import { APP_POOL } from "../../platform/tokens.ts";
import { DriverLinkModule } from "../driver-link/index.ts";
import { DetentionController } from "./detention.controller.ts";
import { DetentionDriverController } from "./detention-driver.controller.ts";
import { DetentionDriverService } from "./detention-driver-service.ts";
import { DetentionService } from "./detention-service.ts";
import { DETENTION_DRIVER_SERVICE, DETENTION_SERVICE } from "./tokens.ts";

/** Loadlane Detention (ADR 0026): waiting time at stops, warnings and claims. */
@Module({
  imports: [DriverLinkModule],
  controllers: [DetentionController, DetentionDriverController],
  providers: [
    {
      provide: DETENTION_SERVICE,
      inject: [APP_POOL],
      useFactory: (pool: pg.Pool) => new DetentionService(pool),
    },
    {
      provide: DETENTION_DRIVER_SERVICE,
      inject: [APP_POOL],
      useFactory: (pool: pg.Pool) => new DetentionDriverService(pool),
    },
  ],
  exports: [DETENTION_SERVICE],
})
export class DetentionModule {}
