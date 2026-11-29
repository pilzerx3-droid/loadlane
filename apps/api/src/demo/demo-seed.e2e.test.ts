// The demo data command: it fills an organization with labeled sample data, runs only once per
// organization, never creates positions or estimated arrivals, and stays inside its organization.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startTestApi, type TestApi } from "../testing/harness.ts";
import { DEMO_PREFIX, seedDemo } from "./demo-seed.ts";

let api: TestApi;

beforeAll(async () => {
  api = await startTestApi();
});

afterAll(async () => {
  await api.close();
});

async function organization(name: string) {
  const person = await api.person("demo-seed");
  const organizationId = await api.seedOrganization({
    creatorUserId: person.id,
    members: [{ userId: person.id, roles: ["admin"] }],
    name,
  });
  return { organizationId, userId: person.id };
}

describe("seedDemo", () => {
  it("adds labeled sample data through the normal services", async () => {
    const target = await organization("Demo Target");
    const other = await organization("Demo Bystander");
    const summary = await seedDemo(api.db.appPool, target);
    expect(summary).toMatchObject({ transports: 11, quotes: 4, tenders: 2 });

    const count = async (table: string, organizationId: string) =>
      Number(
        (
          await api.ownerRows(
            `SELECT count(*)::int AS n FROM ${table} WHERE organization_id = $1`,
            [organizationId],
          )
        )[0]?.["n"],
      );
    expect(await count("transport", target.organizationId)).toBe(11);
    expect(await count("transport", other.organizationId)).toBe(0);
    expect(await count("spot_tender", target.organizationId)).toBe(2);
    expect(await count("calculation", target.organizationId)).toBe(3);

    // Nothing may look like live tracking: no positions, no arrival estimates.
    expect(await count("eta_estimate", target.organizationId)).toBe(0);
    const names = await api.ownerRows(
      "SELECT name FROM customer WHERE organization_id = $1 UNION ALL SELECT name FROM carrier WHERE organization_id = $1",
      [target.organizationId],
    );
    for (const row of names) expect(String(row["name"]).startsWith(DEMO_PREFIX)).toBe(true);

    const statuses = await api.ownerRows(
      "SELECT DISTINCT status::text AS status FROM transport WHERE organization_id = $1",
      [target.organizationId],
    );
    expect(statuses.length).toBeGreaterThanOrEqual(6);
  });

  it("refuses to add the data twice", async () => {
    const target = await organization("Demo Twice");
    await seedDemo(api.db.appPool, target);
    await expect(seedDemo(api.db.appPool, target)).rejects.toThrow(/already has demo data/);
  });
});
