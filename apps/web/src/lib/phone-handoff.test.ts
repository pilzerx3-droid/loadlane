import { describe, expect, it } from "vitest";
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

describe("createPhoneCode and redeemPhoneCode", () => {
  it("gives a signed-in person a code that makes a session for the phone, once", async () => {
    const deps = makeDeps();
    const id = await signedIn(deps);
    const made = await createPhoneCode(id, deps, NOW, ON);
    expect(made).toMatchObject({ status: "ok", expiresInSeconds: HANDOFF_TTL_SECONDS });
    if (made.status !== "ok") throw new Error("expected a code");

    const redeemed = await redeemPhoneCode(formatHandoffCode(made.code), deps, NOW + 5, ON);
    expect(redeemed.status).toBe("ok");
    if (redeemed.status !== "ok") throw new Error("expected a session");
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

  it("refuses everything when switched off, without a session, and with too little time left", async () => {
    const deps = makeDeps();
    const id = await signedIn(deps);
    expect(await createPhoneCode(id, deps, NOW, {})).toEqual({ status: "disabled" });
    expect(await createPhoneCode(undefined, deps, NOW, ON)).toEqual({ status: "not_signed_in" });
    expect(await createPhoneCode("unknown", deps, NOW, ON)).toEqual({ status: "not_signed_in" });
    const short = await signedIn(deps, {
      ...full,
      accessTokenExpiresAt: NOW + 60,
      refreshToken: undefined,
    });
    expect(await createPhoneCode(short, deps, NOW, ON)).toEqual({ status: "session_too_short" });
    expect(await redeemPhoneCode("ABCDEFGHJK", deps, NOW, {})).toEqual({ status: "disabled" });
  });

  it("refuses a wrong code and stops guessing after too many tries", async () => {
    const deps = makeDeps();
    expect((await redeemPhoneCode("ABCDEFGHJK", deps, NOW, ON)).status).toBe("invalid");
    expect((await redeemPhoneCode("not a code", deps, NOW, ON)).status).toBe("invalid");
    for (let i = 0; i < MAX_ATTEMPTS_PER_MINUTE; i++)
      await redeemPhoneCode("ABCDEFGHJK", deps, NOW, ON);
    const blocked = await redeemPhoneCode("ABCDEFGHJK", deps, NOW, ON);
    expect(blocked.status).toBe("too_many");
    // even a valid code does not get through while blocked
    const id = await signedIn(deps);
    const made = await createPhoneCode(id, deps, NOW, ON);
    if (made.status !== "ok") throw new Error("expected a code");
    expect((await redeemPhoneCode(made.code, deps, NOW, ON)).status).toBe("too_many");
  });

  it("does not turn an almost expired access token into a session", async () => {
    const deps = makeDeps();
    deps.store.handoffs.set("ABCDEFGHJK", {
      accessToken: "a",
      accessTokenExpiresAt: NOW + 30,
      subject: "s",
    });
    expect((await redeemPhoneCode("ABCDEFGHJK", deps, NOW, ON)).status).toBe("invalid");
  });
});
