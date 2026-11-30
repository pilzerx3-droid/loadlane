import { Module } from "@nestjs/common";
import type pg from "pg";
import type { ObjectStorage } from "../../platform/object-storage.ts";
import type { RuntimeConfig } from "../../config/env.ts";
import { API_CONFIG, APP_POOL, OBJECT_STORAGE } from "../../platform/tokens.ts";
import { DriverLinkModule } from "../driver-link/index.ts";
import { MAIL_SERVICE, NotificationsModule, type MailService } from "../notifications/index.ts";
import { DetentionAutomationController } from "./detention-automation.controller.ts";
import { DetentionAutomationService } from "./detention-automation-service.ts";
import { DetentionClaimService } from "./detention-claim-service.ts";
import { SamsaraFeed } from "../../platform/telematics.ts";
import { DetentionTelematicsController } from "./detention-telematics.controller.ts";
import { DetentionTelematicsService } from "./detention-telematics-service.ts";
import { DetentionVehicleController } from "./detention-vehicle.controller.ts";
import { DetentionVehicleService } from "./detention-vehicle-service.ts";
import { DetentionNoticeService } from "./detention-notice-service.ts";
import { DetentionController } from "./detention.controller.ts";
import { DetentionDriverController } from "./detention-driver.controller.ts";
import { DetentionDriverService } from "./detention-driver-service.ts";
import { DetentionService } from "./detention-service.ts";
import {
  DETENTION_AUTOMATION_SERVICE,
  DETENTION_CLAIM_SERVICE,
  DETENTION_DRIVER_SERVICE,
  DETENTION_NOTICE_SERVICE,
  DETENTION_SERVICE,
  DETENTION_TELEMATICS_SERVICE,
  DETENTION_VEHICLE_SERVICE,
} from "./tokens.ts";

/** Loadlane Detention (ADR 0026): waiting time at stops, warnings and claims. */
@Module({
  imports: [DriverLinkModule, NotificationsModule],
  controllers: [
    DetentionController,
    DetentionDriverController,
    DetentionAutomationController,
    DetentionVehicleController,
    DetentionTelematicsController,
  ],
  providers: [
    {
      provide: DETENTION_TELEMATICS_SERVICE,
      inject: [APP_POOL, API_CONFIG],
      useFactory: (pool: pg.Pool, config: RuntimeConfig) =>
        new DetentionTelematicsService(
          pool,
          new SamsaraFeed(config.samsaraBaseUrl),
          config.webhookKey,
        ),
    },
    {
      provide: DETENTION_VEHICLE_SERVICE,
      inject: [APP_POOL],
      useFactory: (pool: pg.Pool) => new DetentionVehicleService(pool),
    },
    {
      provide: DETENTION_AUTOMATION_SERVICE,
      inject: [APP_POOL, DETENTION_SERVICE],
      useFactory: (pool: pg.Pool, detention: DetentionService) =>
        new DetentionAutomationService(pool, detention),
    },
    {
      provide: DETENTION_SERVICE,
      inject: [APP_POOL],
      useFactory: (pool: pg.Pool) => new DetentionService(pool),
    },
    {
      provide: DETENTION_CLAIM_SERVICE,
      inject: [DETENTION_SERVICE, MAIL_SERVICE, { token: OBJECT_STORAGE, optional: true }],
      useFactory: (detention: DetentionService, mail: MailService, storage?: ObjectStorage) =>
        new DetentionClaimService(detention, mail, storage),
    },
    {
      provide: DETENTION_NOTICE_SERVICE,
      inject: [APP_POOL, MAIL_SERVICE],
      useFactory: (pool: pg.Pool, mail: MailService) => new DetentionNoticeService(pool, mail),
    },
    {
      provide: DETENTION_DRIVER_SERVICE,
      inject: [APP_POOL, API_CONFIG],
      useFactory: (pool: pg.Pool, config: RuntimeConfig) =>
        new DetentionDriverService(pool, (config.driverMaxBackdateMinutes ?? 30) * 60_000),
    },
  ],
  exports: [DETENTION_SERVICE, DETENTION_NOTICE_SERVICE, DETENTION_AUTOMATION_SERVICE],
})
export class DetentionModule {}
