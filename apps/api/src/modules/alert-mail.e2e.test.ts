// End-to-end tests of alert mail (ADR 0023) with an in-memory mail provider (MOCK: nothing leaves the
// process): the setting, who may change it, one digest per run, once per condition and transport,
// retry after a failure, and isolation between organizations.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MemoryMailProvider } from "../platform/mail.ts";
import { startTestApi, type TestApi } from "../testing/harness.ts";
import { ALERT_MAIL_SERVICE, type AlertMailService } from "./notifications/index.ts";

let api: TestApi;
let plain: TestApi;
const mail = new MemoryMailProvider();

beforeAll(async () => {
  api = await startTestApi({ mail });
  plain = await startTestApi();
});

afterAll(async () => {
  await api.close();
  await plain.close();
});

type Json = Record<string, unknown>;

async function body(response: Response): Promise<Json> {
  return (await response.json()) as Json;
}

function service(): AlertMailService {
  return api.app.get<AlertMailService>(ALERT_MAIL_SERVICE, { strict: false });
}

async function workspace(role = "admin", customerName = "Acme Foods") {
  const person = await api.person("alert-mail");
  const organizationId = await api.seedOrganization({
    creatorUserId: person.id,
    members: [{ userId: person.id, roles: [role] }],
    name: "North Star Freight",
  });
  const as = { token: person.token, organizationId };
  const post = async (path: string, json: unknown) => body(await api.call(path, { ...as, json }));
  const customer = await post("/v1/customers", { name: customerName });
  const location = await post("/v1/locations", {
    name: "Dock",
    addressLine1: "1 Main St",
    city: "Dallas",
    state: "TX",
    postalCode: "75001",
    timezone: "America/Chicago",
  });
  const overdue = async () => {
    const stop = (type: string) => ({
      type,
      locationId: location["id"],
      windowStart: "2020-01-01T10:00:00-06:00",
      windowEnd: "2020-01-01T12:00:00-06:00",
    });
    const made = await post("/v1/transports", {
      customerId: customer["id"],
      stops: [stop("pickup"), stop("delivery")],
    });
    return { id: String(made["id"]), reference: String(made["reference"]) };
  };
  const enable = (recipient = "dispatch@example.com", enabled = true) =>
    api.call("/v1/alert-mail", { ...as, method: "PUT", json: { recipient, enabled } });
  return { as, organizationId, person, overdue, enable };
}

describe("alert mail setting", () => {
  it("starts empty, stores an address, and says whether the server can send mail", async () => {
    const w = await workspace();
    const before = await body(await api.call("/v1/alert-mail", w.as));
    expect(before).toEqual({ recipient: null, enabled: false, mailConfigured: true });
    expect((await w.enable()).status).toBe(200);
    expect(await body(await api.call("/v1/alert-mail", w.as))).toEqual({
      recipient: "dispatch@example.com",
      enabled: true,
      mailConfigured: true,
    });
    const audit = await api.ownerRows(
      "SELECT changes FROM audit_log WHERE organization_id = $1 AND action = 'alert_mail.updated'",
      [w.organizationId],
    );
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit)).not.toContain("dispatch@example.com");
  });

  it("rejects an invalid address and a role without integration rights", async () => {
    const w = await workspace();
    expect((await w.enable("not-an-address")).status).toBe(400);
    const sales = await workspace("sales");
    expect((await sales.enable()).status).toBe(403);
    expect((await api.call("/v1/alert-mail", sales.as)).status).toBe(403);
  });

  it("reports that nothing can be sent when the server has no mail setup", async () => {
    const person = await plain.person("alert-mail-plain");
    const organizationId = await plain.seedOrganization({
      creatorUserId: person.id,
      members: [{ userId: person.id, roles: ["admin"] }],
    });
    const response = await plain.call("/v1/alert-mail", { token: person.token, organizationId });
    expect(await body(response)).toMatchObject({ mailConfigured: false });
  });
});

describe("alert mail run", () => {
  it("sends one digest, logs it on behalf of the person who set it up, and mails each condition once", async () => {
    const w = await workspace();
    const first = await w.overdue();
    await w.enable();
    mail.sent.length = 0;

    const run = await service().runOnce();
    expect(run.mails).toBeGreaterThanOrEqual(1);
    const mine = mail.sent.filter((message) => message.text.includes(first.reference));
    expect(mine).toHaveLength(1);
    expect(mine[0]?.to).toBe("dispatch@example.com");
    expect(mine[0]?.subject).toContain("North Star Freight");
    expect(mine[0]?.text).toContain("Acme Foods");
    expect(mine[0]?.text).toContain("Pickup window has passed");
    expect(mine[0]?.text).toContain("/alerts");

    const logged = await api.ownerRows(
      "SELECT kind, recipient, status, sent_by_user_id FROM mail_log WHERE organization_id = $1",
      [w.organizationId],
    );
    expect(logged).toEqual([
      {
        kind: "alert",
        recipient: "dispatch@example.com",
        status: "sent",
        sent_by_user_id: w.person.id,
      },
    ]);

    // Same conditions again: nothing new, nothing sent.
    mail.sent.length = 0;
    await service().runOnce();
    expect(mail.sent.filter((message) => message.text.includes(first.reference))).toHaveLength(0);

    // A second transport with an alert is mailed alone.
    const second = await w.overdue();
    mail.sent.length = 0;
    await service().runOnce();
    const next = mail.sent.filter((message) => message.text.includes(second.reference));
    expect(next).toHaveLength(1);
    expect(next[0]?.text).not.toContain(first.reference);
  });

  it("sends nothing while switched off, and nothing for an organization without a setting", async () => {
    const off = await workspace();
    const never = await workspace();
    const a = await off.overdue();
    const b = await never.overdue();
    await off.enable("dispatch@example.com", false);
    mail.sent.length = 0;
    await service().runOnce();
    expect(
      mail.sent.some((m) => m.text.includes(a.reference) || m.text.includes(b.reference)),
    ).toBe(false);
  });

  it("tries again after a failed send and marks nothing as mailed", async () => {
    const w = await workspace();
    const item = await w.overdue();
    await w.enable();
    mail.failWith = new Error("smtp down");
    try {
      await service().runOnce();
    } finally {
      mail.failWith = undefined;
    }
    const failed = await api.ownerRows(
      "SELECT status, error_code FROM mail_log WHERE organization_id = $1",
      [w.organizationId],
    );
    expect(failed).toEqual([{ status: "failed", error_code: "mail_send_failed" }]);
    expect(
      await api.ownerRows("SELECT 1 FROM alert_mail_sent WHERE organization_id = $1", [
        w.organizationId,
      ]),
    ).toHaveLength(0);
    mail.sent.length = 0;
    await service().runOnce();
    expect(mail.sent.filter((message) => message.text.includes(item.reference))).toHaveLength(1);
  });

  it("never mixes organizations: a digest lists only its own transports", async () => {
    const a = await workspace("admin", "Alpha Corp");
    const b = await workspace("admin", "Beta Corp");
    await a.overdue();
    await b.overdue();
    await a.enable("a-dispatch@example.com");
    await b.enable("b-dispatch@example.com");
    mail.sent.length = 0;
    await service().runOnce();
    const toA = mail.sent.filter((m) => m.to === "a-dispatch@example.com");
    const toB = mail.sent.filter((m) => m.to === "b-dispatch@example.com");
    expect(toA).toHaveLength(1);
    expect(toB).toHaveLength(1);
    expect(toA[0]?.text).toContain("Alpha Corp");
    expect(toA[0]?.text).not.toContain("Beta Corp");
    expect(toB[0]?.text).toContain("Beta Corp");
    expect(toB[0]?.text).not.toContain("Alpha Corp");
  });
});
