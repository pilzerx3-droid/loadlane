import { createHash, randomBytes } from "node:crypto";
import type { Redis } from "ioredis";
import { z } from "zod";

/** A signed-in browser session. It lives on the server only; the browser holds an opaque id. */
export interface SessionData {
  accessToken: string;
  /** Epoch seconds. */
  accessTokenExpiresAt: number;
  refreshToken?: string | undefined;
  idToken?: string | undefined;
  subject: string;
  /** The organization the person is working in. Must be one they belong to; checked again on every page. */
  activeOrganizationId?: string | undefined;
}

/**
 * What a one-time code stands for (ADR 0031): a copy of a dispatcher's session, or the address of a Driver
 * Link (the driver app needs no sign-in, only the link).
 */
export type HandoffPayload =
  { kind: "session"; session: SessionData } | { kind: "driver"; path: string };

/** What has to be remembered between redirecting to the provider and its callback. */
export interface PendingLogin {
  state: string;
  nonce: string;
  codeVerifier: string;
}

export interface SessionStore {
  createSession(data: SessionData, ttlSeconds: number): Promise<string>;
  getSession(id: string): Promise<SessionData | undefined>;
  /** Replaces the data and keeps the remaining lifetime (the absolute session limit does not slide). */
  updateSession(id: string, data: SessionData): Promise<void>;
  destroySession(id: string): Promise<void>;
  savePendingLogin(pending: PendingLogin, ttlSeconds: number): Promise<string>;
  /** Returns the record and deletes it in one step, so a callback can be used only once. */
  takePendingLogin(id: string): Promise<PendingLogin | undefined>;
  /** Development only (ADR 0031): keeps what a phone picks up once with a code. */
  createHandoff(payload: HandoffPayload, ttlSeconds: number): Promise<string>;
  /** Returns it and deletes it in one step, so a code works only once. */
  takeHandoff(code: string): Promise<HandoffPayload | undefined>;
  /** Counts one try to redeem a code in a time window and returns how many there have been. */
  countHandoffAttempt(windowSeconds: number): Promise<number>;
}

const sessionSchema = z.object({
  accessToken: z.string().min(1),
  accessTokenExpiresAt: z.number().int(),
  refreshToken: z.string().min(1).optional(),
  idToken: z.string().min(1).optional(),
  subject: z.string().min(1),
  activeOrganizationId: z.uuid().optional(),
});

const handoffSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("session"), session: sessionSchema }),
  z.object({
    kind: z.literal("driver"),
    path: z.string().regex(/^\/d\/[A-Za-z0-9_%.~-]{20,300}$/),
  }),
]);

const pendingSchema = z.object({
  state: z.string().min(1),
  nonce: z.string().min(1),
  codeVerifier: z.string().min(1),
});

/** Letters and digits without the easily confused ones (no I, O, 0, 1). */
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** Ten characters from 32: 50 bits, written like "ABCDE-FGHJK" for the person to type. */
export function newHandoffCode(): string {
  const bytes = randomBytes(10);
  let code = "";
  for (const byte of bytes) code += CODE_ALPHABET[byte % CODE_ALPHABET.length];
  return code;
}

/** Upper case, without dashes or spaces; undefined when it cannot be a code. */
export function normalizeHandoffCode(input: string): string | undefined {
  const code = input.toUpperCase().replace(/[\s-]/g, "");
  return /^[A-HJ-NP-Z2-9]{10}$/.test(code) ? code : undefined;
}

export function formatHandoffCode(code: string): string {
  return `${code.slice(0, 5)}-${code.slice(5)}`;
}

const ID_PATTERN = /^[A-Za-z0-9_-]{20,128}$/;

function newId(): string {
  return randomBytes(32).toString("base64url");
}

/** Session store on Valkey (Redis compatible). Keys are `<prefix>session:<id>` and `<prefix>login:<id>`. */
export class ValkeySessionStore implements SessionStore {
  constructor(
    private readonly redis: Redis,
    private readonly prefix = "ll:",
  ) {}

  async createSession(data: SessionData, ttlSeconds: number): Promise<string> {
    const id = newId();
    await this.redis.set(this.sessionKey(id), JSON.stringify(data), "EX", ttlSeconds);
    return id;
  }

  async getSession(id: string): Promise<SessionData | undefined> {
    if (!ID_PATTERN.test(id)) return undefined;
    const raw = await this.redis.get(this.sessionKey(id));
    if (!raw) return undefined;
    const parsed = sessionSchema.safeParse(safeJson(raw));
    return parsed.success ? stripUndefined(parsed.data) : undefined;
  }

  async updateSession(id: string, data: SessionData): Promise<void> {
    if (!ID_PATTERN.test(id)) return;
    // XX: only if the session still exists. KEEPTTL: do not extend the absolute lifetime.
    await this.redis.set(this.sessionKey(id), JSON.stringify(data), "KEEPTTL", "XX");
  }

  async destroySession(id: string): Promise<void> {
    if (!ID_PATTERN.test(id)) return;
    await this.redis.del(this.sessionKey(id));
  }

  async savePendingLogin(pending: PendingLogin, ttlSeconds: number): Promise<string> {
    const id = newId();
    await this.redis.set(this.loginKey(id), JSON.stringify(pending), "EX", ttlSeconds);
    return id;
  }

  async takePendingLogin(id: string): Promise<PendingLogin | undefined> {
    if (!ID_PATTERN.test(id)) return undefined;
    const raw = await this.redis.getdel(this.loginKey(id));
    if (!raw) return undefined;
    const parsed = pendingSchema.safeParse(safeJson(raw));
    return parsed.success ? parsed.data : undefined;
  }

  async createHandoff(payload: HandoffPayload, ttlSeconds: number): Promise<string> {
    const code = newHandoffCode();
    await this.redis.set(this.handoffKey(code), JSON.stringify(payload), "EX", ttlSeconds);
    return code;
  }

  async takeHandoff(code: string): Promise<HandoffPayload | undefined> {
    const normalized = normalizeHandoffCode(code);
    if (!normalized) return undefined;
    const raw = await this.redis.getdel(this.handoffKey(normalized));
    if (!raw) return undefined;
    const parsed = handoffSchema.safeParse(safeJson(raw));
    if (!parsed.success) return undefined;
    return parsed.data.kind === "session"
      ? { kind: "session", session: stripUndefined(parsed.data.session) }
      : parsed.data;
  }

  async countHandoffAttempt(windowSeconds: number): Promise<number> {
    const key = `${this.prefix}handoff-attempts`;
    const count = await this.redis.incr(key);
    if (count === 1) await this.redis.expire(key, windowSeconds);
    return count;
  }

  private handoffKey(code: string): string {
    // Only a hash of the code is stored.
    return `${this.prefix}handoff:${createHash("sha256").update(code).digest("hex")}`;
  }

  private sessionKey(id: string): string {
    return `${this.prefix}session:${id}`;
  }

  private loginKey(id: string): string {
    return `${this.prefix}login:${id}`;
  }
}

function safeJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

/** zod leaves optional keys out; this keeps the SessionData shape exact. */
function stripUndefined(data: z.infer<typeof sessionSchema>): SessionData {
  return {
    accessToken: data.accessToken,
    accessTokenExpiresAt: data.accessTokenExpiresAt,
    subject: data.subject,
    ...(data.refreshToken === undefined ? {} : { refreshToken: data.refreshToken }),
    ...(data.idToken === undefined ? {} : { idToken: data.idToken }),
    ...(data.activeOrganizationId === undefined
      ? {}
      : { activeOrganizationId: data.activeOrganizationId }),
  };
}
