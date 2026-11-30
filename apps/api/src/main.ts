import "reflect-metadata";
import { createAppPool } from "@loadlane/db";
import { Redis } from "ioredis";
import { createApp } from "./create-app.ts";
import { ALERT_MAIL_SERVICE, type AlertMailService } from "./modules/notifications/index.ts";
import {
  DETENTION_AUTOMATION_SERVICE,
  DETENTION_NOTICE_SERVICE,
  DETENTION_TELEMATICS_SERVICE,
  type DetentionAutomationService,
  type DetentionTelematicsService,
  type DetentionNoticeService,
} from "./modules/detention/index.ts";
import { RedisThrottlerStorage } from "./platform/redis-throttler-storage.ts";
import { AnthropicAiProvider } from "./platform/ai.ts";
import { OrsGeocodingProvider, OrsRoutingProvider } from "./platform/geo-providers.ts";
import { SmtpMailProvider } from "./platform/mail.ts";
import { S3ObjectStorage } from "./platform/object-storage.ts";
import { startTelemetry } from "./platform/telemetry.ts";
import { loadApiConfig, loadEnvFileIfPresent } from "./config/env.ts";

loadEnvFileIfPresent();
const config = loadApiConfig(process.env);

const telemetry = startTelemetry({ exporter: config.tracesExporter, serviceName: "loadlane-api" });
const pool = createAppPool(config.databaseUrl);
const storage = config.s3 ? new S3ObjectStorage(config.s3) : undefined;
if (storage) {
  storage.ensureBucket().catch((error: unknown) => {
    console.error(
      "File storage is not ready:",
      error instanceof Error ? error.message : String(error),
    );
  });
}
const mail = config.mail
  ? new SmtpMailProvider({ url: config.mail.smtpUrl, from: config.mail.from })
  : undefined;
const geocoding = config.ors ? new OrsGeocodingProvider(config.ors) : undefined;
const routing = config.ors ? new OrsRoutingProvider(config.ors) : undefined;
const ai = config.ai ? new AnthropicAiProvider(config.ai) : undefined;
// A rate limit shared by all instances needs a store they all reach; without one each instance counts alone.
const limiterRedis = config.rateLimitRedisUrl
  ? new Redis(config.rateLimitRedisUrl, { maxRetriesPerRequest: 1, enableOfflineQueue: false })
  : undefined;
limiterRedis?.on("error", () => undefined); // outages are reported once by the storage, not on every retry
const rateLimitStorage = limiterRedis
  ? new RedisThrottlerStorage(limiterRedis, (message) => console.warn(message))
  : undefined;
const app = await createApp({
  config,
  pool,
  rateLimit: { limit: config.rateLimitPerMinute, windowMs: 60_000 },
  openApiEnabled: config.openApiEnabled,
  log: { level: config.logLevel },
  ...(storage ? { storage } : {}),
  ...(mail ? { mail } : {}),
  ...(geocoding ? { geocoding } : {}),
  ...(routing ? { routing } : {}),
  ...(ai ? { ai } : {}),
  ...(rateLimitStorage ? { rateLimitStorage } : {}),
});

const shutdown = async (): Promise<void> => {
  await app.close();
  await pool.end();
  limiterRedis?.disconnect();
  await telemetry.shutdown();
};
process.once("SIGINT", () => void shutdown());
process.once("SIGTERM", () => void shutdown());

await app.listen(config.port, config.host);

// Alert mail (ADR 0023): look for new alerts every few minutes. Only when mail can be sent at all.
if (config.mail && config.alertMailIntervalMs > 0) {
  const alertMail = app.get<AlertMailService>(ALERT_MAIL_SERVICE, { strict: false });
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    alertMail
      .runOnce()
      .catch((error: unknown) => {
        console.error(
          "Alert mail run failed:",
          error instanceof Error ? error.message : String(error),
        );
      })
      .finally(() => {
        running = false;
      });
  }, config.alertMailIntervalMs);
  timer.unref();
}

// Detention warnings (ADR 0026): 30 minutes before the free time ends, when detention starts and after
// departure. Only when mail can be sent; checked every minute.
if (config.mail) {
  const notices = app.get<DetentionNoticeService>(DETENTION_NOTICE_SERVICE, { strict: false });
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    notices
      .runOnce()
      .catch((error: unknown) => {
        console.error(
          "Detention notice run failed:",
          error instanceof Error ? error.message : String(error),
        );
      })
      .finally(() => {
        running = false;
      });
  }, 60_000);
  timer.unref();
}

// Truck positions from the carriers' telematics providers (ADR 0029, stage 2). Needs the encryption key.
if (config.webhookKey) {
  const telematics = app.get<DetentionTelematicsService>(DETENTION_TELEMATICS_SERVICE, {
    strict: false,
  });
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    telematics
      .runOnce()
      .catch((error: unknown) => {
        console.error(
          "Telematics run failed:",
          error instanceof Error ? error.message : String(error),
        );
      })
      .finally(() => {
        running = false;
      });
  }, 15_000);
  timer.unref();
}

// Automatic draft claims (ADR 0027) for organizations that switched them on. Needs no mail server.
{
  const automation = app.get<DetentionAutomationService>(DETENTION_AUTOMATION_SERVICE, {
    strict: false,
  });
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    automation
      .runOnce()
      .catch((error: unknown) => {
        console.error(
          "Automation run failed:",
          error instanceof Error ? error.message : String(error),
        );
      })
      .finally(() => {
        running = false;
      });
  }, 60_000);
  timer.unref();
}
