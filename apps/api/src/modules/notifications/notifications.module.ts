import { Module } from "@nestjs/common";
import type pg from "pg";
import type { RuntimeConfig } from "../../config/env.ts";
import type { MailProvider } from "../../platform/mail.ts";
import { API_CONFIG, APP_POOL, MAIL_PROVIDER } from "../../platform/tokens.ts";
import { TRANSPORT_SERVICE, TransportOrdersModule } from "../transport-orders/index.ts";
import type { TransportService } from "../transport-orders/index.ts";
import { AlertMailController } from "./alert-mail.controller.ts";
import { AlertMailService } from "./alert-mail-service.ts";
import { MailService } from "./mail-service.ts";
import { NotificationsController } from "./notifications.controller.ts";
import { ALERT_MAIL_SERVICE, MAIL_SERVICE } from "./tokens.ts";

/** Outgoing e-mail (ADR 0021): the mail service other modules use, the log of what was sent, and alert mail (ADR 0023). */
@Module({
  imports: [TransportOrdersModule],
  controllers: [NotificationsController, AlertMailController],
  providers: [
    {
      provide: MAIL_SERVICE,
      inject: [APP_POOL, MAIL_PROVIDER, API_CONFIG],
      useFactory: (pool: pg.Pool, provider: MailProvider, config: RuntimeConfig) =>
        new MailService(pool, provider, config.appUrl ?? "http://localhost:3000"),
    },
    {
      provide: ALERT_MAIL_SERVICE,
      inject: [APP_POOL, MAIL_SERVICE, TRANSPORT_SERVICE],
      useFactory: (pool: pg.Pool, mail: MailService, transports: TransportService) =>
        new AlertMailService(pool, mail, transports),
    },
  ],
  exports: [MAIL_SERVICE, ALERT_MAIL_SERVICE],
})
export class NotificationsModule {}
