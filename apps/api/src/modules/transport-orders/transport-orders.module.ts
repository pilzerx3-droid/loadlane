import { Module } from "@nestjs/common";
import type pg from "pg";
import type { AiProvider } from "../../platform/ai.ts";
import { AI_PROVIDER, APP_POOL } from "../../platform/tokens.ts";
import { IntakeController } from "./intake.controller.ts";
import { TransportIntake } from "./intake.ts";
import { TransportController } from "./transport.controller.ts";
import { TransportService } from "./transport-service.ts";
import { TransportImporter } from "./transport-import.ts";
import { TRANSPORT_IMPORTER, TRANSPORT_INTAKE, TRANSPORT_SERVICE } from "./tokens.ts";

/** Transports with stops, status model and event history (ADR 0014). */
@Module({
  controllers: [TransportController, IntakeController],
  providers: [
    {
      provide: TRANSPORT_INTAKE,
      inject: [APP_POOL, AI_PROVIDER],
      useFactory: (pool: pg.Pool, ai: AiProvider) => new TransportIntake(pool, ai),
    },
    {
      provide: TRANSPORT_SERVICE,
      inject: [APP_POOL],
      useFactory: (pool: pg.Pool) => new TransportService(pool),
    },
    {
      provide: TRANSPORT_IMPORTER,
      inject: [APP_POOL, TRANSPORT_SERVICE],
      useFactory: (pool: pg.Pool, service: TransportService) =>
        new TransportImporter(pool, service),
    },
  ],
  // The integrations module creates transports for API keys through the same service and rules.
  exports: [TRANSPORT_SERVICE],
})
export class TransportOrdersModule {}
