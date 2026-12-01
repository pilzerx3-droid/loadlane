import { describe, expect, it, vi } from "vitest";
import { makeDeps } from "../testing/helpers";
import {
  HANDOFF_TTL_SECONDS,
  MAX_ATTEMPTS_PER_MINUTE,
  createPhoneCode,
  handoffEnabled,
  phoneSessionFrom,
  redeemPhoneCode,
} from "./phone-handoff";
import {
  formatHandoffCode,
  newHandoffCode,
  normalizeHandoffCode,
  type SessionData,
} from "./session-store";

const ON = { PHONE_HANDOFF: "1", NODE_ENV: "development" };
const NOW = 1_900_000_000;
const DISPATCHER = { role: "dispatcher" } as const;
const TRANSPORT = "22222222-2222-4222-8222-222222222222";
const TOKEN = "driver-token-0123456789abcdefghijklmnopqrstuv";

const full: SessionData = {
  accessToken: "access-1",
  accessTokenExpiresAt: NOW + 3600,
  refreshToken: "refresh-1",
  idToken: "id-1",
  subject: "user-1",
  activeOrganizationId: "11111111-1111-4111-8111-111111111111",
};

async function signedIn(deps: ReturnType<typeof makeDeps>, data: SessionData = full) {
  return deps.store.createSession(data, 3600);
}

/** A stand-in for the API's Driver Link endpoint. */
function linkApi(status = 201): typeof fetch {
  return vi.fn(() =>
    Promise.resolve(
      new Response(
        JSON.stringify(
          status === 201
            ? {
                id: "33333333-3333-4333-8333-333333333333",
                transportId: TRANSPORT,
                state: "active",
                expiresAt: "2030-01-01T00:00:00.000Z",
                createdAt: "2029-01-01T00:00:00.000Z",
                revokedAt: null,
                createdBy: { id: "u", displayName: "Ada" },
                consent: null,
                token: TOKEN,
              }
            : { code: "x" },
        ),
        { status },
      ),
    ),
  );
}

describe("handoffEnabled", () => {
  it("is on only when the start script switched it on and never in production", () => {
    expect(handoffEnabled(ON)).toBe(true);
    expect(handoffEnabled({})).toBe(false);
    expect(handoffEnabled({ PHONE_HANDOFF: "true" })).toBe(false);
    expect(handoffEnabled({ PHONE_HANDOFF: "1", NODE_ENV: "production" })).toBe(false);
  });
});

describe("codes", () => {
  it("are ten characters without the confusing ones, and are read back however they are typed", () => {
    for (let i = 0; i < 200; i++) {
      const code = newHandoffCode();
      expect(code).toMatch(/^[A-HJ-NP-Z2-9]{10}$/);
      expect(normalizeHandoffCode(formatHandoffCode(code).toLowerCase())).toBe(code);
      expect(normalizeHandoffCode(` ${code.slice(0, 5)} - ${code.slice(5)} `)).toBe(code);
    }
    expect(formatHandoffCode("ABCDEFGHJK")).toBe("ABCDE-FGHJK");
    expect(normalizeHandoffCode("short")).toBeUndefined();
    expect(normalizeHandoffCode("ABCDEFGHJ0")).toBeUndefined(); // 0 is not in the alphabet
    expect(normalizeHandoffCode("")).toBeUndefined();
  });
});

describe("phoneSessionFrom", () => {
  it("keeps the access and drops the refresh and ID tokens", () => {
    expect(phoneSessionFrom(full)).toEqual({
      accessToken: "access-1",
      accessTokenExpiresAt: NOW + 3600,
      subject: "user-1",
      activeOrganizationId: "11111111-1111-4111-8111-111111111111",
    });
  });
});

describe("a dispatcher code", () => {
  it("gives a signed-in person a code that makes a session for the phone and opens the dashboard, once", async () => {
    const deps = makeDeps();
    const id = await signedIn(deps);
    const made = await createPhoneCode(id, DISPATCHER, deps, NOW, ON);
    expect(made).toMatchObject({ status: "ok", expiresInSeconds: HANDOFF_TTL_SECONDS });
    if (made.status !== "ok") throw new Error("expected a code");

    const redeemed = await redeemPhoneCode(formatHandoffCode(made.code), deps, NOW + 5, ON);
    expect(redeemed.status).toBe("ok");
    if (redeemed.status !== "ok") throw new Error("expected a session");
    expect(redeemed.location).toBe("/");
    expect(redeemed.setCookie).toMatch(/^ll_session=session-\d+; Path=\//);
    expect(redeemed.setCookie).toContain("HttpOnly");
    expect(redeemed.setCookie).toContain("SameSite=Lax");

    // the phone's session has no refresh token and lives no longer than the access token
    const phone = [...deps.store.sessions.entries()].find(([key]) => key !== id)?.[1];
    expect(phone).toEqual(phoneSessionFrom(full));
    expect(Math.max(...deps.store.ttls)).toBeLessThanOrEqual(3600);

    // the code worked once
    expect((await redeemPhoneCode(made.code, deps, NOW + 6, ON)).status).toBe("invalid");
  });

  it("is refused when switched off, without a session, and with too little time left", async () => {
    const deps = makeDeps();
    const id = await signedIn(deps);
    expect(await createPhoneCode(id, DISPATCHER, deps, NOW, {})).toEqual({ status: "disabled" });
    expect(await createPhoneCode(undefined, DISPATCHER, deps, NOW, ON)).toEqual({
      status: "not_signed_in",
    });
    expect(await createPhoneCode("unknown", DISPATCHER, deps, NOW, ON)).toEqual({
      status: "not_signed_in",
    });
    const short = await signedIn(deps, {
      ...full,
      accessTokenExpiresAt: NOW + 60,
      refreshToken: undefined,
    });
    expect(await createPhoneCode(short, DISPATCHER, deps, NOW, ON)).toEqual({
      status: "session_too_short",
    });
    expect(await redeemPhoneCode("ABCDEFGHJK", deps, NOW, {})).toEqual({ status: "disabled" });
  });

  it("does not turn an almost expired access token into a session", async () => {
    const deps = makeDeps();
    deps.store.handoffs.set("ABCDEFGHJK", {
      kind: "session",
      session: { accessToken: "a", accessTokenExpiresAt: NOW + 30, subject: "s" },
    });
    expect((await redeemPhoneCode("ABCDEFGHJK", deps, NOW, ON)).status).toBe("invalid");
  });
});

describe("a driver code", () => {
  it("makes a Driver Link as the signed-in person and opens the driver app, without any session", async () => {
    const deps = makeDeps();
    const id = await signedIn(deps);
    const api = linkApi();
    const made = await createPhoneCode(
      id,
      { role: "driver", transportId: TRANSPORT },
      deps,
      NOW,
      ON,
      api,
    );
    expect(made.status).toBe("ok");
    if (made.status !== "ok") throw new Error("expected a code");
    // the link was made through the API with the person's own access token
    const call = (api as unknown as { mock: { calls: [string | URL, RequestInit][] } }).mock
      .calls[0];
    expect(String(call?.[0])).toContain(`/v1/transports/${TRANSPORT}/driver-links`);
    expect(JSON.stringify(call?.[1]?.headers)).toContain("Bearer access-1");

    const sessionsBefore = deps.store.sessions.size;
    const redeemed = await redeemPhoneCode(made.code, deps, NOW + 3, ON);
    expect(redeemed).toEqual({ status: "ok", location: `/d/${TOKEN}` });
    // the phone gets the driver app only: no cookie, no new session
    expect(deps.store.sessions.size).toBe(sessionsBefore);
    expect((await redeemPhoneCode(made.code, deps, NOW + 4, ON)).status).toBe("invalid");
  });

  it("passes on what the API says: no permission, unknown or finished transport, trouble", async () => {
    const deps = makeDeps();
    const id = await signedIn(deps);
    const ask = (status: number) =>
      createPhoneCode(
        id,
        { role: "driver", transportId: TRANSPORT },
        deps,
        NOW,
        ON,
        linkApi(status),
      );
    expect(await ask(403)).toEqual({ status: "forbidden" });
    expect(await ask(404)).toEqual({ status: "not_found" });
    expect(await ask(409)).toEqual({ status: "closed" });
    expect(await ask(500)).toEqual({ status: "unavailable" });
    expect(await ask(401)).toEqual({ status: "not_signed_in" });
    expect(deps.store.handoffs.size).toBe(0); // no code without a link
  });

  it("never lets a stored address outside /d/ through", async () => {
    const deps = makeDeps();
    deps.store.handoffs.set("ABCDEFGHJK", { kind: "driver", path: "/d/" + TOKEN });
    expect((await redeemPhoneCode("ABCDEFGHJK", deps, NOW, ON)).status).toBe("ok");
  });
});

describe("guessing", () => {
  it("refuses a wrong code and stops guessing after too many tries, even for a valid code", async () => {
    const deps = makeDeps();
    expect((await redeemPhoneCode("ABCDEFGHJK", deps, NOW, ON)).status).toBe("invalid");
    expect((await redeemPhoneCode("not a code", deps, NOW, ON)).status).toBe("invalid");
    for (let i = 0; i < MAX_ATTEMPTS_PER_MINUTE; i++) {
      await redeemPhoneCode("ABCDEFGHJK", deps, NOW, ON);
    }
    expect((await redeemPhoneCode("ABCDEFGHJK", deps, NOW, ON)).status).toBe("too_many");
    const id = await signedIn(deps);
    const made = await createPhoneCode(id, DISPATCHER, deps, NOW, ON);
    if (made.status !== "ok") throw new Error("expected a code");
    expect((await redeemPhoneCode(made.code, deps, NOW, ON)).status).toBe("too_many");
  });
});
