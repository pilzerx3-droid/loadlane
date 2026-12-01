import { Redis } from "ioredis";
import { loadWebConfig, type WebConfig } from "./config";
import type { AuthDeps } from "./auth-routes";
import { OpenIdClientFlow } from "./oidc-flow";
import { ValkeySessionStore } from "./session-store";

interface Shared {
  config: WebConfig;
  redis: Redis;
  oidc: OpenIdClientFlow;
}

const holder = globalThis as unknown as { __loadlaneShared?: Shared };

/**
 * Server-side dependencies. The expensive parts (configuration, the Valkey connection, the OIDC client) are
 * created on first use, not at build time, and kept on globalThis so that hot reloading in development does
 * not open new connections. The session store is a thin wrapper and is created on every call: kept on
 * globalThis it would stay at the code it had when the server started, and after an edit the running server
 * would use old code for the store (this once made new phone codes unreadable).
 */
export function getAuthDeps(): AuthDeps {
  holder.__loadlaneShared ??= (() => {
    const config = loadWebConfig(process.env);
    const redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 2 });
    redis.on("error", (error: Error) => console.error("Valkey connection error:", error.message));
    return { config, redis, oidc: new OpenIdClientFlow(config) };
  })();
  const { config, redis, oidc } = holder.__loadlaneShared;
  return {
    config,
    store: new ValkeySessionStore(redis),
    oidc,
    log: (message, error) => {
      console.error(message, error instanceof Error ? error.message : (error ?? ""));
    },
  };
}
