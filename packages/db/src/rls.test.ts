// Tenant isolation tests (ADR 0002, backlog P1-05). Needs the local PostgreSQL (pnpm infra:up).
// Two organizations, A and B, are created through the application role. Every test then checks what
// organization A can and cannot see or change, including deliberately wrong queries.
import { createHash, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, expectPgError, type TestDatabase } from "./testing/test-database.ts";
import { withTenant, type TenantContext } from "./tenant.ts";

const orgA = randomUUID();
const orgB = randomUUID();
const userA = randomUUID();
const userB = randomUUID();
const userBoth = randomUUID();
const membershipA = randomUUID();
const membershipB = randomUUID();

/** Tables whose rows carry an organization_id. */
const TENANT_TABLES = [
  "membership",
  "membership_role",
  "audit_log",
  "customer",
  "carrier",
  "location",
  "transport_counter",
  "transport",
  "stop",
  "transport_event",
  "document",
  "driver_link",
  "driver_consent",
  "position_event",
  "last_position",
  "tracking_link",
  "calculation",
  "quote_counter",
  "quote",
  "spot_tender",
  "spot_invitation",
  "spot_bid",
  "tariff",
  "tariff_version",
  "api_key",
  "external_ref",
  "mail_log",
  "eta_estimate",
  "webhook_endpoint",
  "webhook_delivery",
  "alert_mail_setting",
  "alert_mail_sent",
  "automation_setting",
  "telematics_vehicle",
  "transport_vehicle",
  "telematics_position",
  "telematics_connection",
  "driver",
  "detention_terms",
  "stop_event",
  "detention_claim",
  "detention_claim_event",
  "detention_notice_sent",
] as const;

/** Tables in schema public that deliberately have no row-level security. */
const TABLES_WITHOUT_RLS = new Set([
  "role", // fixed catalog, no customer data, read-only for the application
  "spatial_ref_sys", // PostGIS reference table
]);

let testDb: TestDatabase;

function run<T>(context: TenantContext, fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  return withTenant(testDb.appPool, context, ({ client }) => fn(client));
}

async function count(context: TenantContext, sql: string, params: unknown[] = []): Promise<number> {
  const result = await run(context, (c) =>
    c.query<{ n: number }>(`SELECT count(*)::int AS n ${sql}`, params),
  );
  return result.rows[0]?.n ?? -1;
}

async function seedOrganization(
  organizationId: string,
  adminUserId: string,
  adminMembershipId: string,
  name: string,
): Promise<void> {
  await run({ organizationId, userId: adminUserId }, async (c) => {
    await c.query(
      "INSERT INTO organization (id, name, slug, timezone) VALUES ($1, $2, $3, 'America/Chicago')",
      [organizationId, name, `org-${organizationId}`],
    );
    await c.query("INSERT INTO app_user (id, email, display_name) VALUES ($1, $2, $3)", [
      adminUserId,
      `${adminUserId}@example.com`,
      `Admin of ${name}`,
    ]);
    await c.query(
      "INSERT INTO membership (id, organization_id, user_id, status) VALUES ($1, $2, $3, 'active')",
      [adminMembershipId, organizationId, adminUserId],
    );
    await c.query(
      "INSERT INTO membership_role (organization_id, membership_id, role_key) VALUES ($1, $2, 'admin')",
      [organizationId, adminMembershipId],
    );
    await c.query(
      "INSERT INTO audit_log (organization_id, actor_type, actor_user_id, action) VALUES ($1, 'user', $2, 'organization.created')",
      [organizationId, adminUserId],
    );
    const customerRow = await c.query<{ id: string }>(
      "INSERT INTO customer (organization_id, name) VALUES ($1, 'Customer') RETURNING id",
      [organizationId],
    );
    const carrierRow = await c.query<{ id: string }>(
      "INSERT INTO carrier (organization_id, name) VALUES ($1, 'Carrier') RETURNING id",
      [organizationId],
    );
    const locationRow = await c.query<{ id: string }>(
      "INSERT INTO location (organization_id, name, address_line1, city, state, postal_code, timezone) VALUES ($1, 'Dock', '1 Main St', 'Dallas', 'TX', '75001', 'America/Chicago') RETURNING id",
      [organizationId],
    );
    await c.query("INSERT INTO transport_counter (organization_id, last_number) VALUES ($1, 1)", [
      organizationId,
    ]);
    const transportRow = await c.query<{ id: string }>(
      "INSERT INTO transport (organization_id, number, customer_id, created_by_user_id) VALUES ($1, 1, $2, $3) RETURNING id",
      [organizationId, customerRow.rows[0]?.id, adminUserId],
    );
    const stopRow = await c.query<{ id: string }>(
      "INSERT INTO stop (organization_id, transport_id, sequence, type, location_id, window_start, window_end) VALUES ($1, $2, 1, 'pickup', $3, now(), now() + interval '2 hours') RETURNING id",
      [organizationId, transportRow.rows[0]?.id, locationRow.rows[0]?.id],
    );
    await c.query(
      "INSERT INTO transport_event (organization_id, transport_id, source, actor_user_id, to_status) VALUES ($1, $2, 'user', $3, 'created')",
      [organizationId, transportRow.rows[0]?.id, adminUserId],
    );
    await c.query(
      "INSERT INTO document (organization_id, transport_id, type, filename, content_type, size_bytes, storage_key, uploaded_by_user_id) VALUES ($1, $2, 'photo', 'a.png', 'image/png', 10, $3, $4)",
      [organizationId, transportRow.rows[0]?.id, `test/${organizationId}/a.png`, adminUserId],
    );
    const linkRow = await c.query<{ id: string }>(
      "INSERT INTO driver_link (organization_id, transport_id, token_hash, expires_at, created_by_user_id) VALUES ($1, $2, $3, now() + interval '2 days', $4) RETURNING id",
      [organizationId, transportRow.rows[0]?.id, tokenHash(organizationId), adminUserId],
    );
    await c.query(
      "INSERT INTO driver_consent (organization_id, driver_link_id, text_version) VALUES ($1, $2, 1)",
      [organizationId, linkRow.rows[0]?.id],
    );
    await c.query(
      "INSERT INTO driver (organization_id, name, phone) VALUES ($1, 'Driver', '555-0100')",
      [organizationId],
    );
    await c.query(
      "INSERT INTO detention_terms (organization_id, customer_id, created_by_user_id) VALUES ($1, $2, $3)",
      [organizationId, customerRow.rows[0]?.id, adminUserId],
    );
    await c.query(
      "INSERT INTO stop_event (organization_id, stop_id, type, source, occurred_at, latitude, longitude, accuracy_m, driver_link_id) VALUES ($1, $2, 'arrived', 'geofence', now(), 32.78, -96.8, 15, $3)",
      [organizationId, stopRow.rows[0]?.id, linkRow.rows[0]?.id],
    );
    const claimRow = await c.query<{ id: string }>(
      "INSERT INTO detention_claim (organization_id, stop_id, customer_id, engine_version, billable_minutes, hourly_rate_cents, amount_cents, snapshot, created_by_user_id) VALUES ($1, $2, $3, 1, 60, 7500, 7500, '{}', $4) RETURNING id",
      [organizationId, stopRow.rows[0]?.id, customerRow.rows[0]?.id, adminUserId],
    );
    await c.query(
      "INSERT INTO detention_notice_sent (organization_id, stop_id, kind) VALUES ($1, $2, 'approaching')",
      [organizationId, stopRow.rows[0]?.id],
    );
    await c.query(
      "INSERT INTO detention_claim_event (organization_id, claim_id, kind, to_status, actor_user_id) VALUES ($1, $2, 'created', 'draft', $3)",
      [organizationId, claimRow.rows[0]?.id, adminUserId],
    );
    const calculationRow = await c.query<{ id: string }>(
      `INSERT INTO calculation (organization_id, customer_id, name, engine_version, pricing_mode, input, result, cost_cents, price_cents, contribution_cents, markup_bp, margin_bp, created_by_user_id)
       VALUES ($1, $2, 'Dallas to Houston', 1, 'markup', '{}', '{}', 90000, 103500, 13500, 1500, 1304, $3) RETURNING id`,
      [organizationId, customerRow.rows[0]?.id, adminUserId],
    );
    await c.query("INSERT INTO quote_counter (organization_id, last_number) VALUES ($1, 1)", [
      organizationId,
    ]);
    await c.query(
      "INSERT INTO quote (organization_id, number, calculation_id, customer_id, price_cents, valid_until, created_by_user_id) VALUES ($1, 1, $2, $3, 103500, current_date + 14, $4)",
      [organizationId, calculationRow.rows[0]?.id, customerRow.rows[0]?.id, adminUserId],
    );
    const keyRow = await c.query<{ id: string }>(
      "INSERT INTO api_key (organization_id, name, key_prefix, key_hash, scopes, created_by_user_id) VALUES ($1, 'ERP', 'll_live_ab12', $2, ARRAY['transport:write'], $3) RETURNING id",
      [
        organizationId,
        createHash("sha256").update(`key-${organizationId}`).digest("hex"),
        adminUserId,
      ],
    );
    await c.query(
      "INSERT INTO external_ref (organization_id, api_key_id, entity_type, external_id, internal_id, request_hash) VALUES ($1, $2, 'transport', 'SAP-1', $3, 'h')",
      [organizationId, keyRow.rows[0]?.id, transportRow.rows[0]?.id],
    );
    await c.query(
      "INSERT INTO mail_log (organization_id, kind, recipient, status, sent_by_user_id) VALUES ($1, 'tracking_link', 'customer@example.com', 'sent', $2)",
      [organizationId, adminUserId],
    );
    await c.query(
      "INSERT INTO eta_estimate (organization_id, transport_id, computed_at, based_on_recorded_at, from_latitude, from_longitude, distance_m, duration_s, eta_at, provider) VALUES ($1, $2, now(), now(), 32.7, -96.8, 386000, 14400, now() + interval '4 hours', 'openrouteservice')",
      [organizationId, transportRow.rows[0]?.id],
    );
    const endpointRow = await c.query<{ id: string }>(
      "INSERT INTO webhook_endpoint (organization_id, url, secret_encrypted, events, created_by_user_id) VALUES ($1, 'https://hooks.example.com/in', 'x.y.z', ARRAY['transport.status_changed'], $2) RETURNING id",
      [organizationId, adminUserId],
    );
    await c.query(
      "INSERT INTO webhook_delivery (organization_id, endpoint_id, event_id, event_type, payload) VALUES ($1, $2, gen_random_uuid(), 'transport.status_changed', '{}')",
      [organizationId, endpointRow.rows[0]?.id],
    );
    await c.query(
      "INSERT INTO alert_mail_setting (organization_id, recipient, updated_by_user_id) VALUES ($1, 'dispatch@example.com', $2)",
      [organizationId, adminUserId],
    );
    await c.query(
      "INSERT INTO alert_mail_sent (organization_id, transport_id, condition) VALUES ($1, $2, 'no_position')",
      [organizationId, transportRow.rows[0]?.id],
    );
    await c.query(
      "INSERT INTO automation_setting (organization_id, auto_detention_claims, updated_by_user_id) VALUES ($1, true, $2)",
      [organizationId, adminUserId],
    );
    const vehicleRow = await c.query<{ id: string }>(
      "INSERT INTO telematics_vehicle (organization_id, name, provider, external_id, created_by_user_id) VALUES ($1, 'Truck 1', 'samsara', 'v-1', $2) RETURNING id",
      [organizationId, adminUserId],
    );
    await c.query(
      "INSERT INTO transport_vehicle (transport_id, organization_id, vehicle_id, assigned_by_user_id) VALUES ($1, $2, $3, $4)",
      [transportRow.rows[0]?.id, organizationId, vehicleRow.rows[0]?.id, adminUserId],
    );
    await c.query(
      "INSERT INTO telematics_position (organization_id, vehicle_id, recorded_at, latitude, longitude, api_key_id) VALUES ($1, $2, now(), 32.7, -96.8, $3)",
      [organizationId, vehicleRow.rows[0]?.id, keyRow.rows[0]?.id],
    );
    await c.query(
      "INSERT INTO telematics_connection (organization_id, provider, region, token_encrypted, created_by_user_id) VALUES ($1, 'samsara', 'us', 'enc', $2)",
      [organizationId, adminUserId],
    );
    const tariffRow = await c.query<{ id: string }>(
      "INSERT INTO tariff (organization_id, name, kind, customer_id, created_by_user_id) VALUES ($1, 'Acme sell', 'sell', $2, $3) RETURNING id",
      [organizationId, customerRow.rows[0]?.id, adminUserId],
    );
    await c.query(
      "INSERT INTO tariff_version (organization_id, tariff_id, version, valid_from, lines, created_by_user_id) VALUES ($1, $2, 1, current_date, '[]', $3)",
      [organizationId, tariffRow.rows[0]?.id, adminUserId],
    );
    const tenderRow = await c.query<{ id: string }>(
      "INSERT INTO spot_tender (organization_id, transport_id, response_deadline, created_by_user_id) VALUES ($1, $2, now() + interval '1 day', $3) RETURNING id",
      [organizationId, transportRow.rows[0]?.id, adminUserId],
    );
    const invitationRow = await c.query<{ id: string }>(
      "INSERT INTO spot_invitation (organization_id, tender_id, carrier_id, token_hash, expires_at, created_by_user_id) VALUES ($1, $2, $3, $4, now() + interval '1 day', $5) RETURNING id",
      [
        organizationId,
        tenderRow.rows[0]?.id,
        carrierRow.rows[0]?.id,
        createHash("sha256").update(`spot-${organizationId}`).digest("hex"),
        adminUserId,
      ],
    );
    await c.query(
      "INSERT INTO spot_bid (organization_id, tender_id, carrier_id, invitation_id, price_cents) VALUES ($1, $2, $3, $4, 85000)",
      [organizationId, tenderRow.rows[0]?.id, carrierRow.rows[0]?.id, invitationRow.rows[0]?.id],
    );
    await c.query(
      "INSERT INTO tracking_link (organization_id, transport_id, token_hash, expires_at, created_by_user_id) VALUES ($1, $2, $3, now() + interval '2 days', $4)",
      [
        organizationId,
        transportRow.rows[0]?.id,
        createHash("sha256").update(`tracking-${organizationId}`).digest("hex"),
        adminUserId,
      ],
    );
    await c.query(
      "INSERT INTO position_event (organization_id, transport_id, driver_link_id, recorded_at, latitude, longitude, accuracy_m) VALUES ($1, $2, $3, now(), 32.78, -96.8, 12)",
      [organizationId, transportRow.rows[0]?.id, linkRow.rows[0]?.id],
    );
    await c.query(
      "INSERT INTO last_position (organization_id, transport_id, recorded_at, received_at, latitude, longitude) VALUES ($1, $2, now(), now(), 32.78, -96.8)",
      [organizationId, transportRow.rows[0]?.id],
    );
  });
}

function tokenHash(organizationId: string): string {
  return createHash("sha256").update(`token-${organizationId}`).digest("hex");
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  await seedOrganization(orgA, userA, membershipA, "Organization A");
  await seedOrganization(orgB, userB, membershipB, "Organization B");

  // One person who belongs to both organizations.
  await run({ userId: userBoth }, (c) =>
    c.query("INSERT INTO app_user (id, email, display_name) VALUES ($1, $2, 'Both')", [
      userBoth,
      `${userBoth}@example.com`,
    ]),
  );
  for (const organizationId of [orgA, orgB]) {
    await run({ organizationId, userId: userBoth }, (c) =>
      c.query(
        "INSERT INTO membership (organization_id, user_id, status) VALUES ($1, $2, 'active')",
        [organizationId, userBoth],
      ),
    );
  }
});

afterAll(async () => {
  await testDb.drop();
});

describe("tenant isolation", () => {
  it.each(TENANT_TABLES)("%s: each organization sees only its own rows", async (table) => {
    for (const [organizationId, other] of [
      [orgA, orgB],
      [orgB, orgA],
    ] as const) {
      const rows = await run({ organizationId }, (c) =>
        c.query<{ organization_id: string }>(`SELECT DISTINCT organization_id FROM ${table}`),
      );
      expect(rows.rows.map((row) => row.organization_id)).toEqual([organizationId]);
      // The deliberately wrong query: ask for the other organization explicitly.
      expect(
        await count({ organizationId }, `FROM ${table} WHERE organization_id = $1`, [other]),
      ).toBe(0);
    }
  });

  it("organization: each tenant sees only itself, even when asking for the other id", async () => {
    expect(await count({ organizationId: orgA }, "FROM organization")).toBe(1);
    expect(await count({ organizationId: orgA }, "FROM organization WHERE id = $1", [orgB])).toBe(
      0,
    );
    expect(await count({ organizationId: orgB }, "FROM organization WHERE id = $1", [orgA])).toBe(
      0,
    );
  });

  it("app_user: a tenant sees its own members and nobody else", async () => {
    const names = await run({ organizationId: orgA }, (c) =>
      c.query<{ id: string }>("SELECT id FROM app_user ORDER BY id"),
    );
    expect(names.rows.map((row) => row.id).sort()).toEqual([userA, userBoth].sort());
    expect(await count({ organizationId: orgA }, "FROM app_user WHERE id = $1", [userB])).toBe(0);
  });

  it("rejects inserts that claim another organization", async () => {
    const stranger = randomUUID();
    const attempts: [string, string, unknown[]][] = [
      [
        "membership",
        "INSERT INTO membership (organization_id, user_id) VALUES ($1, $2)",
        [orgB, userA],
      ],
      [
        "membership_role",
        "INSERT INTO membership_role (organization_id, membership_id, role_key) VALUES ($1, $2, 'sales')",
        [orgB, membershipB],
      ],
      [
        "audit_log",
        "INSERT INTO audit_log (organization_id, actor_type, action) VALUES ($1, 'system', 'forged')",
        [orgB],
      ],
      [
        "organization",
        "INSERT INTO organization (id, name, slug, timezone) VALUES ($1, 'Intruder', 'intruder', 'UTC')",
        [stranger],
      ],
      ["customer", "INSERT INTO customer (organization_id, name) VALUES ($1, 'Forged')", [orgB]],
      [
        "document",
        "INSERT INTO document (organization_id, transport_id, type, filename, content_type, size_bytes, storage_key, uploaded_by_user_id) VALUES ($1, gen_random_uuid(), 'photo', 'x', 'image/png', 1, 'k', $2)",
        [orgB, userA],
      ],
      [
        "driver_link",
        "INSERT INTO driver_link (organization_id, transport_id, token_hash, expires_at, created_by_user_id) VALUES ($1, gen_random_uuid(), repeat('a', 64), now(), $2)",
        [orgB, userA],
      ],
      [
        "driver_consent",
        "INSERT INTO driver_consent (organization_id, driver_link_id, text_version) VALUES ($1, gen_random_uuid(), 1)",
        [orgB],
      ],
      [
        "tracking_link",
        "INSERT INTO tracking_link (organization_id, transport_id, token_hash, expires_at, created_by_user_id) VALUES ($1, gen_random_uuid(), repeat('b', 64), now(), $2)",
        [orgB, userA],
      ],
      ["quote_counter", "INSERT INTO quote_counter (organization_id) VALUES ($1)", [orgB]],
      [
        "api_key",
        "INSERT INTO api_key (organization_id, name, key_prefix, key_hash, scopes, created_by_user_id) VALUES ($1, 'Forged', 'x', repeat('d', 64), ARRAY['transport:write'], $2)",
        [orgB, userA],
      ],
      [
        "external_ref",
        "INSERT INTO external_ref (organization_id, api_key_id, entity_type, external_id, internal_id, request_hash) VALUES ($1, gen_random_uuid(), 'transport', 'X', gen_random_uuid(), 'h')",
        [orgB],
      ],
      [
        "mail_log",
        "INSERT INTO mail_log (organization_id, kind, recipient, status, sent_by_user_id) VALUES ($1, 'quote', 'forged@example.com', 'sent', $2)",
        [orgB, userA],
      ],
      [
        "eta_estimate",
        "INSERT INTO eta_estimate (organization_id, transport_id, computed_at, based_on_recorded_at, from_latitude, from_longitude, distance_m, duration_s, eta_at, provider) VALUES ($1, gen_random_uuid(), now(), now(), 1, 1, 1, 1, now(), 'openrouteservice')",
        [orgB],
      ],
      [
        "webhook_endpoint",
        "INSERT INTO webhook_endpoint (organization_id, url, secret_encrypted, events, created_by_user_id) VALUES ($1, 'https://evil.example.com', 'x', ARRAY['transport.status_changed'], $2)",
        [orgB, userA],
      ],
      [
        "webhook_delivery",
        "INSERT INTO webhook_delivery (organization_id, endpoint_id, event_id, event_type, payload) VALUES ($1, gen_random_uuid(), gen_random_uuid(), 'x', '{}')",
        [orgB],
      ],
      [
        "alert_mail_setting",
        "INSERT INTO alert_mail_setting (organization_id, recipient, updated_by_user_id) VALUES ($1, 'forged@example.com', $2)",
        [orgB, userA],
      ],
      [
        "alert_mail_sent",
        "INSERT INTO alert_mail_sent (organization_id, transport_id, condition) VALUES ($1, gen_random_uuid(), 'no_position')",
        [orgB],
      ],
      [
        "automation_setting",
        "INSERT INTO automation_setting (organization_id, auto_detention_claims, updated_by_user_id) VALUES ($1, true, $2)",
        [orgB, userA],
      ],
      [
        "telematics_vehicle",
        "INSERT INTO telematics_vehicle (organization_id, name, provider, external_id, created_by_user_id) VALUES ($1, 'Forged', 'samsara', 'x', $2)",
        [orgB, userA],
      ],
      [
        "telematics_position",
        "INSERT INTO telematics_position (organization_id, vehicle_id, recorded_at, latitude, longitude, api_key_id) VALUES ($1, gen_random_uuid(), now(), 1, 1, gen_random_uuid())",
        [orgB],
      ],
      [
        "telematics_connection",
        "INSERT INTO telematics_connection (organization_id, provider, region, token_encrypted, created_by_user_id) VALUES ($1, 'samsara', 'us', 'x', $2)",
        [orgB, userA],
      ],
      [
        "tariff",
        "INSERT INTO tariff (organization_id, name, kind, created_by_user_id) VALUES ($1, 'Forged', 'sell', $2)",
        [orgB, userA],
      ],
      [
        "tariff_version",
        "INSERT INTO tariff_version (organization_id, tariff_id, version, valid_from, lines, created_by_user_id) VALUES ($1, gen_random_uuid(), 1, current_date, '[]', $2)",
        [orgB, userA],
      ],
      [
        "spot_tender",
        "INSERT INTO spot_tender (organization_id, transport_id, response_deadline, created_by_user_id) VALUES ($1, gen_random_uuid(), now(), $2)",
        [orgB, userA],
      ],
      [
        "spot_invitation",
        "INSERT INTO spot_invitation (organization_id, tender_id, carrier_id, token_hash, expires_at, created_by_user_id) VALUES ($1, gen_random_uuid(), gen_random_uuid(), repeat('c', 64), now(), $2)",
        [orgB, userA],
      ],
      [
        "spot_bid",
        "INSERT INTO spot_bid (organization_id, tender_id, carrier_id, price_cents, entered_by_user_id) VALUES ($1, gen_random_uuid(), gen_random_uuid(), 100, $2)",
        [orgB, userA],
      ],
      [
        "quote",
        "INSERT INTO quote (organization_id, number, calculation_id, customer_id, price_cents, valid_until, created_by_user_id) VALUES ($1, 9, gen_random_uuid(), gen_random_uuid(), 1, current_date, $2)",
        [orgB, userA],
      ],
      [
        "calculation",
        "INSERT INTO calculation (organization_id, name, engine_version, pricing_mode, input, result, cost_cents, price_cents, contribution_cents, created_by_user_id) VALUES ($1, 'Forged', 1, 'price', '{}', '{}', 1, 1, 0, $2)",
        [orgB, userA],
      ],
      [
        "position_event",
        "INSERT INTO position_event (organization_id, transport_id, driver_link_id, recorded_at, latitude, longitude) VALUES ($1, gen_random_uuid(), gen_random_uuid(), now(), 1, 1)",
        [orgB],
      ],
      [
        "last_position",
        "INSERT INTO last_position (organization_id, transport_id, recorded_at, received_at, latitude, longitude) VALUES ($1, gen_random_uuid(), now(), now(), 1, 1)",
        [orgB],
      ],
      ["driver", "INSERT INTO driver (organization_id, name) VALUES ($1, 'Forged')", [orgB]],
      [
        "detention_terms",
        "INSERT INTO detention_terms (organization_id, customer_id, created_by_user_id) VALUES ($1, gen_random_uuid(), $2)",
        [orgB, userA],
      ],
      [
        "stop_event",
        "INSERT INTO stop_event (organization_id, stop_id, type, source, occurred_at, recorded_by_user_id) VALUES ($1, gen_random_uuid(), 'arrived', 'dispatcher', now(), $2)",
        [orgB, userA],
      ],
      [
        "detention_claim",
        "INSERT INTO detention_claim (organization_id, stop_id, customer_id, engine_version, billable_minutes, hourly_rate_cents, amount_cents, snapshot, created_by_user_id) VALUES ($1, gen_random_uuid(), gen_random_uuid(), 1, 0, 0, 0, '{}', $2)",
        [orgB, userA],
      ],
      [
        "detention_claim_event",
        "INSERT INTO detention_claim_event (organization_id, claim_id, kind) VALUES ($1, gen_random_uuid(), 'created')",
        [orgB],
      ],
      [
        "detention_notice_sent",
        "INSERT INTO detention_notice_sent (organization_id, stop_id, kind) VALUES ($1, gen_random_uuid(), 'started')",
        [orgB],
      ],
      ["transport_counter", "INSERT INTO transport_counter (organization_id) VALUES ($1)", [orgB]],
      ["carrier", "INSERT INTO carrier (organization_id, name) VALUES ($1, 'Forged')", [orgB]],
      [
        "location",
        "INSERT INTO location (organization_id, name, address_line1, city, state, postal_code, timezone) VALUES ($1, 'Forged', '1 St', 'X', 'TX', '1', 'UTC')",
        [orgB],
      ],
    ];
    for (const [table, sql, params] of attempts) {
      await expectPgError(
        run({ organizationId: orgA, userId: userA }, (c) => c.query(sql, params)),
        "42501",
      );
      expect(table).toBeTruthy();
    }
  });

  it("cannot move a row to another organization by updating organization_id", async () => {
    await expectPgError(
      run({ organizationId: orgA }, (c) =>
        c.query("UPDATE membership SET organization_id = $1 WHERE id = $2", [orgB, membershipA]),
      ),
      "42501",
    );
  });

  it("updates and deletes aimed at another organization touch zero rows", async () => {
    await run({ organizationId: orgA }, async (c) => {
      const updates = await Promise.all([
        c.query("UPDATE organization SET name = 'hacked' WHERE id = $1", [orgB]),
        c.query("UPDATE membership SET status = 'removed' WHERE organization_id = $1", [orgB]),
        c.query("DELETE FROM membership_role WHERE organization_id = $1", [orgB]),
        c.query("UPDATE customer SET name = 'hacked' WHERE organization_id = $1", [orgB]),
        c.query("UPDATE carrier SET name = 'hacked' WHERE organization_id = $1", [orgB]),
        c.query("UPDATE location SET name = 'hacked' WHERE organization_id = $1", [orgB]),
        c.query("UPDATE transport SET notes = 'hacked' WHERE organization_id = $1", [orgB]),
        c.query("UPDATE stop SET notes = 'hacked' WHERE organization_id = $1", [orgB]),
        c.query("DELETE FROM stop WHERE organization_id = $1", [orgB]),
        c.query("UPDATE document SET filename = 'hacked' WHERE organization_id = $1", [orgB]),
        c.query("UPDATE driver_link SET revoked_at = now() WHERE organization_id = $1", [orgB]),
        c.query("UPDATE driver_consent SET withdrawn_at = now() WHERE organization_id = $1", [
          orgB,
        ]),
      ]);
      expect(updates.map((result) => result.rowCount)).toEqual([
        0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
      ]);
    });

    // Organization B is untouched.
    const row = await run({ organizationId: orgB }, (c) =>
      c.query<{ name: string }>("SELECT name FROM organization WHERE id = $1", [orgB]),
    );
    expect(row.rows[0]?.name).toBe("Organization B");
    expect(await count({ organizationId: orgB }, "FROM membership_role")).toBe(1);
    expect(await count({ organizationId: orgB }, "FROM membership WHERE status = 'removed'")).toBe(
      0,
    );
  });

  it("driver_link: a presented token reveals exactly its own link and nothing else", async () => {
    const own = await run({ driverTokenHash: tokenHash(orgA) }, (c) =>
      c.query<{ organization_id: string }>("SELECT organization_id FROM driver_link"),
    );
    expect(own.rows.map((row) => row.organization_id)).toEqual([orgA]);
    // A token that matches nothing reveals nothing, and consent stays invisible without a tenant.
    const unknown = "0".repeat(64);
    expect(await count({ driverTokenHash: unknown }, "FROM driver_link")).toBe(0);
    expect(await count({ driverTokenHash: tokenHash(orgA) }, "FROM driver_consent")).toBe(0);
    // A token alone cannot change anything.
    const revoke = await run({ driverTokenHash: tokenHash(orgA) }, (c) =>
      c.query("UPDATE driver_link SET revoked_at = now()"),
    );
    expect(revoke.rowCount).toBe(0);
  });

  it("driver_link: only revocation can change, and links and consent cannot be deleted", async () => {
    await expectPgError(
      run({ organizationId: orgA }, (c) =>
        c.query("UPDATE driver_link SET expires_at = now() + interval '1 year'"),
      ),
      "42501",
    );
    await expectPgError(
      run({ organizationId: orgA }, (c) => c.query("DELETE FROM driver_link")),
      "42501",
    );
    await expectPgError(
      run({ organizationId: orgA }, (c) => c.query("DELETE FROM driver_consent")),
      "42501",
    );
  });

  it("tracking_link: a token reveals only its own link, only revocation changes, nothing is deleted", async () => {
    const hash = createHash("sha256").update(`tracking-${orgA}`).digest("hex");
    const own = await run({ trackingTokenHash: hash }, (c) =>
      c.query<{ organization_id: string }>("SELECT organization_id FROM tracking_link"),
    );
    expect(own.rows.map((row) => row.organization_id)).toEqual([orgA]);
    expect(await count({ trackingTokenHash: "0".repeat(64) }, "FROM tracking_link")).toBe(0);
    // A driver token does not open a tracking link, and a tracking token cannot change anything.
    expect(await count({ driverTokenHash: hash }, "FROM tracking_link")).toBe(0);
    const revoke = await run({ trackingTokenHash: hash }, (c) =>
      c.query("UPDATE tracking_link SET revoked_at = now()"),
    );
    expect(revoke.rowCount).toBe(0);
    await expectPgError(
      run({ organizationId: orgA }, (c) =>
        c.query("UPDATE tracking_link SET expires_at = now() + interval '1 year'"),
      ),
      "42501",
    );
    await expectPgError(
      run({ organizationId: orgA }, (c) => c.query("DELETE FROM tracking_link")),
      "42501",
    );
    const other = await run({ organizationId: orgA }, (c) =>
      c.query("UPDATE tracking_link SET revoked_at = now() WHERE organization_id = $1", [orgB]),
    );
    expect(other.rowCount).toBe(0);
  });

  it("calculation: a frozen snapshot that cannot be changed or removed, with consistent money", async () => {
    await expectPgError(
      run({ organizationId: orgA }, (c) => c.query("UPDATE calculation SET price_cents = 1")),
      "42501",
    );
    await expectPgError(
      run({ organizationId: orgA }, (c) => c.query("DELETE FROM calculation")),
      "42501",
    );
    const insert = (cost: number, price: number, contribution: number) =>
      run({ organizationId: orgA, userId: userA }, (c) =>
        c.query(
          "INSERT INTO calculation (organization_id, name, engine_version, pricing_mode, input, result, cost_cents, price_cents, contribution_cents, created_by_user_id) VALUES ($1, 'x', 1, 'price', '{}', '{}', $2, $3, $4, $5)",
          [orgA, cost, price, contribution, userA],
        ),
      );
    await expectPgError(insert(100, 150, 999), "23514"); // contribution must equal price - cost
    await expectPgError(insert(-1, 10, 11), "23514"); // no negative amounts
    await insert(100, 90, -10); // a price below cost is a valid, negative contribution
  });

  it("quote: never deleted, only status and draft text can change, statuses stay consistent", async () => {
    await expectPgError(
      run({ organizationId: orgA }, (c) => c.query("DELETE FROM quote")),
      "42501",
    );
    await expectPgError(
      run({ organizationId: orgA }, (c) => c.query("UPDATE quote SET price_cents = 1")),
      "42501",
    );
    await expectPgError(
      run({ organizationId: orgA }, (c) => c.query("UPDATE quote SET status = 'sent'")),
      "23514", // a sent quote needs sent_at
    );
    await expectPgError(
      run({ organizationId: orgA }, (c) =>
        c.query("UPDATE quote SET status = 'accepted', sent_at = now()"),
      ),
      "23514", // an accepted quote needs decided_at
    );
    const other = await run({ organizationId: orgA }, (c) =>
      c.query("UPDATE quote SET notes = 'hacked' WHERE organization_id = $1", [orgB]),
    );
    expect(other.rowCount).toBe(0);
    await run({ organizationId: orgA }, (c) =>
      c.query("UPDATE quote SET status = 'sent', sent_at = now()"),
    );
  });

  it("spot freight: tokens reveal one invitation, nothing is deleted, bids keep one live price per carrier", async () => {
    const hash = createHash("sha256").update(`spot-${orgA}`).digest("hex");
    const own = await run({ spotTokenHash: hash }, (c) =>
      c.query<{ organization_id: string }>("SELECT organization_id FROM spot_invitation"),
    );
    expect(own.rows.map((row) => row.organization_id)).toEqual([orgA]);
    expect(await count({ spotTokenHash: hash }, "FROM spot_tender")).toBe(0);
    expect(await count({ spotTokenHash: hash }, "FROM spot_bid")).toBe(0);
    expect(await count({ driverTokenHash: hash }, "FROM spot_invitation")).toBe(0);
    for (const table of ["spot_tender", "spot_invitation", "spot_bid"]) {
      await expectPgError(
        run({ organizationId: orgA }, (c) => c.query(`DELETE FROM ${table}`)),
        "42501",
      );
    }
    await expectPgError(
      run({ organizationId: orgA }, (c) => c.query("UPDATE spot_bid SET price_cents = 1")),
      "42501",
    );
    // A second live bid of the same carrier on the same tender is refused; a superseded one is not.
    const ids = await run({ organizationId: orgA }, (c) =>
      c.query<{ tender_id: string; carrier_id: string; invitation_id: string }>(
        "SELECT tender_id, carrier_id, invitation_id FROM spot_bid",
      ),
    );
    const bid = ids.rows[0];
    const insert = () =>
      run({ organizationId: orgA }, (c) =>
        c.query(
          "INSERT INTO spot_bid (organization_id, tender_id, carrier_id, invitation_id, price_cents) VALUES ($1, $2, $3, $4, 80000)",
          [orgA, bid?.tender_id, bid?.carrier_id, bid?.invitation_id],
        ),
      );
    await expectPgError(insert(), "23505");
    await run({ organizationId: orgA }, (c) =>
      c.query("UPDATE spot_bid SET status = 'superseded'"),
    );
    await insert();
    // One open tender per transport.
    await expectPgError(
      run({ organizationId: orgA, userId: userA }, async (c) => {
        const t = await c.query<{ transport_id: string }>("SELECT transport_id FROM spot_tender");
        await c.query(
          "INSERT INTO spot_tender (organization_id, transport_id, response_deadline, created_by_user_id) VALUES ($1, $2, now(), $3)",
          [orgA, t.rows[0]?.transport_id, userA],
        );
      }),
      "23505",
    );
  });

  it("tariff: versions are immutable, a tariff only renames or archives, parties match the kind", async () => {
    await expectPgError(
      run({ organizationId: orgA }, (c) => c.query("UPDATE tariff_version SET lines = '[1]'")),
      "42501",
    );
    await expectPgError(
      run({ organizationId: orgA }, (c) => c.query("DELETE FROM tariff_version")),
      "42501",
    );
    await expectPgError(
      run({ organizationId: orgA }, (c) => c.query("UPDATE tariff SET kind = 'buy'")),
      "42501",
    );
    await run({ organizationId: orgA }, (c) => c.query("UPDATE tariff SET name = 'Renamed'"));
    // A buy tariff cannot name a customer; a second version needs a new version number and date.
    await expectPgError(
      run({ organizationId: orgA, userId: userA }, async (c) => {
        const customerId = (await c.query<{ id: string }>("SELECT id FROM customer LIMIT 1"))
          .rows[0]?.id;
        await c.query(
          "INSERT INTO tariff (organization_id, name, kind, customer_id, created_by_user_id) VALUES ($1, 'Bad', 'buy', $2, $3)",
          [orgA, customerId, userA],
        );
      }),
      "23514",
    );
    await expectPgError(
      run({ organizationId: orgA, userId: userA }, async (c) => {
        const tariffId = (await c.query<{ id: string }>("SELECT id FROM tariff LIMIT 1")).rows[0]
          ?.id;
        await c.query(
          "INSERT INTO tariff_version (organization_id, tariff_id, version, valid_from, lines, created_by_user_id) VALUES ($1, $2, 1, current_date + 5, '[]', $3)",
          [orgA, tariffId, userA],
        );
      }),
      "23505",
    );
  });

  it("api_key: a presented key reveals only itself, only usage and revocation change, nothing is deleted", async () => {
    const hash = createHash("sha256").update(`key-${orgA}`).digest("hex");
    const own = await run({ apiKeyHash: hash }, (c) =>
      c.query<{ organization_id: string }>("SELECT organization_id FROM api_key"),
    );
    expect(own.rows.map((row) => row.organization_id)).toEqual([orgA]);
    expect(await count({ apiKeyHash: "0".repeat(64) }, "FROM api_key")).toBe(0);
    expect(await count({ apiKeyHash: hash }, "FROM external_ref")).toBe(0);
    const touch = await run({ apiKeyHash: hash }, (c) =>
      c.query("UPDATE api_key SET last_used_at = now()"),
    );
    expect(touch.rowCount).toBe(0); // the key alone cannot change anything
    await run({ organizationId: orgA }, (c) => c.query("UPDATE api_key SET last_used_at = now()"));
    await expectPgError(
      run({ organizationId: orgA }, (c) => c.query("UPDATE api_key SET scopes = ARRAY['x']")),
      "42501",
    );
    await expectPgError(
      run({ organizationId: orgA }, (c) => c.query("DELETE FROM api_key")),
      "42501",
    );
    await expectPgError(
      run({ organizationId: orgA }, (c) =>
        c.query("UPDATE external_ref SET internal_id = gen_random_uuid()"),
      ),
      "42501",
    );
    await expectPgError(
      run({ organizationId: orgA }, (c) => c.query("DELETE FROM external_ref")),
      "42501",
    );
    // The same external object cannot be registered twice.
    await expectPgError(
      run({ organizationId: orgA }, async (c) => {
        const row = (
          await c.query<{ api_key_id: string; internal_id: string }>(
            "SELECT api_key_id, internal_id FROM external_ref",
          )
        ).rows[0];
        await c.query(
          "INSERT INTO external_ref (organization_id, api_key_id, entity_type, external_id, internal_id, request_hash) VALUES ($1, $2, 'transport', 'SAP-1', $3, 'h2')",
          [orgA, row?.api_key_id, row?.internal_id],
        );
      }),
      "23505",
    );
  });

  it("location: coordinates are all-or-nothing and are cleared when the address changes", async () => {
    await expectPgError(
      run({ organizationId: orgA }, (c) => c.query("UPDATE location SET latitude = 32.7")),
      "23514",
    );
    await expectPgError(
      run({ organizationId: orgA }, (c) =>
        c.query(
          "UPDATE location SET latitude = 95, longitude = 0, geocoded_at = now(), geocode_source = 'manual'",
        ),
      ),
      "23514",
    );
    const set =
      "UPDATE location SET latitude = 32.78, longitude = -96.8, geocoded_at = now(), geocode_source = 'provider'";
    await run({ organizationId: orgA }, (c) => c.query(set));
    // A change that is not about the address keeps the coordinates.
    await run({ organizationId: orgA }, (c) => c.query("UPDATE location SET notes = 'dock 3'"));
    expect(await count({ organizationId: orgA }, "FROM location WHERE latitude IS NOT NULL")).toBe(
      1,
    );
    // A new address without new coordinates removes the old ones: they described another place.
    await run({ organizationId: orgA }, (c) => c.query("UPDATE location SET city = 'Plano'"));
    expect(await count({ organizationId: orgA }, "FROM location WHERE latitude IS NOT NULL")).toBe(
      0,
    );
    // A new address together with new coordinates keeps the new ones.
    await run({ organizationId: orgA }, (c) =>
      c.query(
        "UPDATE location SET city = 'Irving', latitude = 32.81, longitude = -96.95, geocoded_at = now(), geocode_source = 'manual'",
      ),
    );
    expect(await count({ organizationId: orgA }, "FROM location WHERE latitude = 32.81")).toBe(1);
    expect(await count({ organizationId: orgB }, "FROM location WHERE latitude IS NOT NULL")).toBe(
      0,
    );
  });

  it("eta_estimate: an estimate can be replaced but not deleted, and one organization cannot touch the other's", async () => {
    await expectPgError(
      run({ organizationId: orgA }, (c) => c.query("DELETE FROM eta_estimate")),
      "42501",
    );
    const foreign = await run({ organizationId: orgA }, (c) =>
      c.query("UPDATE eta_estimate SET duration_s = 1 WHERE organization_id = $1", [orgB]),
    );
    expect(foreign.rowCount).toBe(0);
    const own = await run({ organizationId: orgA }, (c) =>
      c.query("UPDATE eta_estimate SET duration_s = 7200"),
    );
    expect(own.rowCount).toBe(1);
    await expectPgError(
      run({ organizationId: orgA }, (c) => c.query("UPDATE eta_estimate SET provider = 'guess'")),
      "23514",
    );
  });

  it("webhooks: endpoints are switched off not deleted, deliveries only change progress", async () => {
    await expectPgError(
      run({ organizationId: orgA }, (c) => c.query("DELETE FROM webhook_endpoint")),
      "42501",
    );
    await expectPgError(
      run({ organizationId: orgA }, (c) =>
        c.query("UPDATE webhook_endpoint SET url = 'https://x.example.com'"),
      ),
      "42501",
    );
    await expectPgError(
      run({ organizationId: orgA }, (c) => c.query("DELETE FROM webhook_delivery")),
      "42501",
    );
    await expectPgError(
      run({ organizationId: orgA }, (c) => c.query("UPDATE webhook_delivery SET payload = '{}'")),
      "42501",
    );
    const progress = await run({ organizationId: orgA }, (c) =>
      c.query("UPDATE webhook_delivery SET attempts = 1, status = 'pending'"),
    );
    expect(progress.rowCount).toBe(1);
    const foreign = await run({ organizationId: orgA }, (c) =>
      c.query("UPDATE webhook_delivery SET attempts = 9 WHERE organization_id = $1", [orgB]),
    );
    expect(foreign.rowCount).toBe(0);
    await expectPgError(
      run({ organizationId: orgA }, (c) => c.query("UPDATE webhook_delivery SET status = 'sent'")),
      "23514",
    );
  });

  it("alert_mail_setting: can be changed, never deleted, and another organization cannot touch it", async () => {
    await expectPgError(
      run({ organizationId: orgA }, (c) => c.query("DELETE FROM alert_mail_setting")),
      "42501",
    );
    const foreign = await run({ organizationId: orgA }, (c) =>
      c.query("UPDATE alert_mail_setting SET enabled = false WHERE organization_id = $1", [orgB]),
    );
    expect(foreign.rowCount).toBe(0);
    const own = await run({ organizationId: orgA, userId: userA }, (c) =>
      c.query("UPDATE alert_mail_setting SET enabled = false"),
    );
    expect(own.rowCount).toBe(1);
    await expectPgError(
      run({ organizationId: orgA }, (c) =>
        c.query("UPDATE alert_mail_setting SET recipient = 'not-an-address'"),
      ),
      "23514",
    );
  });

  it("telematics tables: vehicles are never deleted, positions only by their own organization, and nothing crosses organizations", async () => {
    await expectPgError(
      run({ organizationId: orgA }, (c) => c.query("DELETE FROM telematics_vehicle")),
      "42501",
    );
    await expectPgError(
      run({ organizationId: orgA }, (c) => c.query("UPDATE telematics_position SET latitude = 1")),
      "42501",
    );
    const foreign = await run({ organizationId: orgA }, (c) =>
      c.query("DELETE FROM telematics_position WHERE organization_id = $1", [orgB]),
    );
    expect(foreign.rowCount).toBe(0);
    const seen = await run({ organizationId: orgB }, async (c) => {
      const rows = await Promise.all(
        ["telematics_vehicle", "transport_vehicle", "telematics_position"].map((table) =>
          c.query<{ organization_id: string }>(`SELECT organization_id FROM ${table}`),
        ),
      );
      return rows.flatMap((result) => result.rows);
    });
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((row) => row.organization_id === orgB)).toBe(true);
    const own = await run({ organizationId: orgA }, (c) =>
      c.query("DELETE FROM telematics_position"),
    );
    expect(own.rowCount).toBe(1);
  });

  it("telematics_connection: can be changed, never deleted, and another organization cannot see or touch it", async () => {
    await expectPgError(
      run({ organizationId: orgA }, (c) => c.query("DELETE FROM telematics_connection")),
      "42501",
    );
    await expectPgError(
      run({ organizationId: orgA }, (c) =>
        c.query("UPDATE telematics_connection SET provider = 'x'"),
      ),
      "42501",
    );
    const foreign = await run({ organizationId: orgA }, (c) =>
      c.query("UPDATE telematics_connection SET enabled = false WHERE organization_id = $1", [
        orgB,
      ]),
    );
    expect(foreign.rowCount).toBe(0);
    const seen = await run({ organizationId: orgB }, (c) =>
      c.query<{ organization_id: string }>("SELECT organization_id FROM telematics_connection"),
    );
    expect(seen.rows.length).toBeGreaterThan(0);
    expect(seen.rows.every((row) => row.organization_id === orgB)).toBe(true);
  });

  it("automation_setting: can be changed, never deleted, and another organization cannot touch it", async () => {
    await expectPgError(
      run({ organizationId: orgA }, (c) => c.query("DELETE FROM automation_setting")),
      "42501",
    );
    const foreign = await run({ organizationId: orgA }, (c) =>
      c.query(
        "UPDATE automation_setting SET auto_detention_claims = false WHERE organization_id = $1",
        [orgB],
      ),
    );
    expect(foreign.rowCount).toBe(0);
    const own = await run({ organizationId: orgA, userId: userA }, (c) =>
      c.query("UPDATE automation_setting SET auto_detention_claims = false"),
    );
    expect(own.rowCount).toBe(1);
    const seen = await run({ organizationId: orgB }, (c) =>
      c.query<{ organization_id: string }>("SELECT organization_id FROM automation_setting"),
    );
    expect(seen.rows.every((row) => row.organization_id === orgB)).toBe(true);
  });

  it("alert_mail_sent: append only, one row per transport and condition", async () => {
    await expectPgError(
      run({ organizationId: orgA }, (c) =>
        c.query("UPDATE alert_mail_sent SET condition = 'eta_late'"),
      ),
      "42501",
    );
    await expectPgError(
      run({ organizationId: orgA }, (c) => c.query("DELETE FROM alert_mail_sent")),
      "42501",
    );
    const row = await run({ organizationId: orgA }, (c) =>
      c.query<{ transport_id: string }>("SELECT transport_id FROM alert_mail_sent"),
    );
    await expectPgError(
      run({ organizationId: orgA }, (c) =>
        c.query(
          "INSERT INTO alert_mail_sent (organization_id, transport_id, condition) VALUES ($1, $2, 'no_position')",
          [orgA, row.rows[0]?.transport_id],
        ),
      ),
      "23505",
    );
    await expectPgError(
      run({ organizationId: orgA }, (c) =>
        c.query(
          "INSERT INTO alert_mail_sent (organization_id, transport_id, condition) VALUES ($1, $2, 'made_up')",
          [orgA, row.rows[0]?.transport_id],
        ),
      ),
      "23514",
    );
  });

  it("mail_log: append only, and an invalid status or address fails", async () => {
    await expectPgError(
      run({ organizationId: orgA }, (c) => c.query("UPDATE mail_log SET status = 'failed'")),
      "42501",
    );
    await expectPgError(
      run({ organizationId: orgA }, (c) => c.query("DELETE FROM mail_log")),
      "42501",
    );
    await expectPgError(
      run({ organizationId: orgA, userId: userA }, (c) =>
        c.query(
          "INSERT INTO mail_log (organization_id, kind, recipient, status, sent_by_user_id) VALUES ($1, 'quote', 'a@b.co', 'queued', $2)",
          [orgA, userA],
        ),
      ),
      "23514",
    );
  });

  it("position_event: cannot be updated, other organizations cannot delete, bad coordinates fail", async () => {
    await expectPgError(
      run({ organizationId: orgA }, (c) => c.query("UPDATE position_event SET latitude = 0")),
      "42501",
    );
    const foreign = await run({ organizationId: orgA }, (c) =>
      c.query("DELETE FROM position_event WHERE organization_id = $1", [orgB]),
    );
    expect(foreign.rowCount).toBe(0);
    expect(await count({ organizationId: orgB }, "FROM position_event")).toBe(1);
    const own = await run({ organizationId: orgA }, (c) =>
      c.query<{ transport_id: string; driver_link_id: string }>(
        "SELECT transport_id, driver_link_id FROM position_event",
      ),
    );
    const row = own.rows[0];
    await expectPgError(
      run({ organizationId: orgA }, (c) =>
        c.query(
          "INSERT INTO position_event (organization_id, transport_id, driver_link_id, recorded_at, latitude, longitude) VALUES ($1, $2, $3, now(), 91, 0)",
          [orgA, row?.transport_id, row?.driver_link_id],
        ),
      ),
      "23514",
    );
  });

  it("detention: events and claim history are append only, a claim keeps its amounts, terms stay unique", async () => {
    // events: no change, no delete, not even for the organization that owns them
    await expectPgError(
      run({ organizationId: orgA }, (c) => c.query("UPDATE stop_event SET type = 'departed'")),
      "42501",
    );
    await expectPgError(
      run({ organizationId: orgA }, (c) => c.query("DELETE FROM stop_event")),
      "42501",
    );
    await expectPgError(
      run({ organizationId: orgA }, (c) => c.query("DELETE FROM detention_claim_event")),
      "42501",
    );
    // a claim: status can change, the amount cannot
    await run({ organizationId: orgA }, (c) =>
      c.query("UPDATE detention_claim SET status = 'sent', status_changed_at = now()"),
    );
    await expectPgError(
      run({ organizationId: orgA }, (c) => c.query("UPDATE detention_claim SET amount_cents = 1")),
      "42501",
    );
    await expectPgError(
      run({ organizationId: orgA }, (c) => c.query("UPDATE detention_claim SET status = 'lost'")),
      "23514",
    );
    // the other organization cannot touch it
    const touched = await run({ organizationId: orgB }, (c) =>
      c.query("UPDATE detention_claim SET status = 'paid' WHERE organization_id = $1", [orgA]),
    );
    expect(touched.rowCount).toBe(0);
    // a stop event needs its actor: a person for dispatcher events, a link for the rest
    await expectPgError(
      run({ organizationId: orgA }, (c) =>
        c.query(
          "INSERT INTO stop_event (organization_id, stop_id, type, source, occurred_at) SELECT organization_id, id, 'arrived', 'dispatcher', now() FROM stop",
        ),
      ),
      "23514",
    );
    await expectPgError(
      run({ organizationId: orgA }, (c) =>
        c.query(
          "INSERT INTO stop_event (organization_id, stop_id, type, source, occurred_at, latitude) SELECT organization_id, id, 'arrived', 'driver', now(), 10 FROM stop",
        ),
      ),
      "23514",
    );
    await expectPgError(
      run({ organizationId: orgA }, (c) => c.query("DELETE FROM detention_notice_sent")),
      "42501",
    );
    await expectPgError(
      run({ organizationId: orgA }, (c) =>
        c.query(
          "INSERT INTO detention_notice_sent (organization_id, stop_id, kind) SELECT organization_id, stop_id, 'approaching' FROM detention_notice_sent",
        ),
      ),
      "23505",
    );
    // terms: one default per customer, and values stay in range
    await expectPgError(
      run({ organizationId: orgA, userId: userA }, (c) =>
        c.query(
          "INSERT INTO detention_terms (organization_id, customer_id, created_by_user_id) SELECT organization_id, customer_id, $1 FROM detention_terms",
          [userA],
        ),
      ),
      "23505",
    );
    await expectPgError(
      run({ organizationId: orgA }, (c) =>
        c.query("UPDATE detention_terms SET billing_increment_minutes = 7"),
      ),
      "23514",
    );
  });

  it("organization: a tenant cannot switch modules on for itself", async () => {
    await expectPgError(
      run({ organizationId: orgA }, (c) =>
        c.query("UPDATE organization SET enabled_modules = ARRAY['detention'] WHERE id = $1", [
          orgA,
        ]),
      ),
      "42501",
    );
    await testDb.ownerPool.query(
      "UPDATE organization SET enabled_modules = ARRAY['detention'] WHERE id = $1",
      [orgA],
    );
    const result = await run({ organizationId: orgA }, (c) =>
      c.query<{ enabled_modules: string[] }>("SELECT enabled_modules FROM organization"),
    );
    expect(result.rows[0]?.enabled_modules).toEqual(["detention"]);
    await testDb.ownerPool.query("UPDATE organization SET enabled_modules = '{}' WHERE id = $1", [
      orgA,
    ]);
  });

  it("location: the geofence radius and facility free time stay in range", async () => {
    await expectPgError(
      run({ organizationId: orgA }, (c) => c.query("UPDATE location SET geofence_radius_m = 5")),
      "23514",
    );
    await expectPgError(
      run({ organizationId: orgA }, (c) =>
        c.query("UPDATE location SET detention_free_time_minutes = 5000"),
      ),
      "23514",
    );
    await run({ organizationId: orgA }, (c) =>
      c.query("UPDATE location SET geofence_radius_m = 250, detention_free_time_minutes = 90"),
    );
  });

  it("returns nothing and rejects writes when no tenant is set", async () => {
    for (const table of [
      "organization",
      "app_user",
      "membership",
      "membership_role",
      "audit_log",
      "customer",
      "carrier",
      "location",
      "transport_counter",
      "transport",
      "stop",
      "transport_event",
      "document",
      "driver_link",
      "driver_consent",
      "position_event",
      "last_position",
      "tracking_link",
      "calculation",
      "quote_counter",
      "quote",
      "spot_tender",
      "spot_invitation",
      "spot_bid",
      "tariff",
      "tariff_version",
      "api_key",
      "external_ref",
      "mail_log",
      "eta_estimate",
      "webhook_endpoint",
      "webhook_delivery",
      "alert_mail_setting",
      "alert_mail_sent",
      "automation_setting",
      "telematics_vehicle",
      "transport_vehicle",
      "telematics_position",
      "telematics_connection",
      "driver",
      "detention_terms",
      "stop_event",
      "detention_claim",
      "detention_claim_event",
      "detention_notice_sent",
    ]) {
      expect(await count({}, `FROM ${table}`), table).toBe(0);
    }
    await expectPgError(
      run({}, (c) =>
        c.query(
          "INSERT INTO audit_log (organization_id, actor_type, action) VALUES ($1, 'system', 'x')",
          [orgA],
        ),
      ),
      "42501",
    );
  });

  it("also restricts a non-superuser table owner (FORCE ROW LEVEL SECURITY)", async () => {
    // The local owner role is a PostgreSQL superuser, and superusers bypass RLS no matter what.
    // That is why the application must never connect as the owner. To show what FORCE guarantees
    // for a production owner without that privilege, the test hands the table to a throwaway
    // non-superuser role inside a transaction that is rolled back.
    const client = await testDb.ownerPool.connect();
    try {
      await client.query("BEGIN");
      await client.query("CREATE ROLE rls_probe_owner NOLOGIN NOSUPERUSER NOBYPASSRLS");
      await client.query("ALTER TABLE organization OWNER TO rls_probe_owner");
      await client.query("SET LOCAL ROLE rls_probe_owner");
      const result = await client.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM organization",
      );
      expect(result.rows[0]?.n).toBe(0);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
    // The rollback restored the original owner, and rows still exist for the tenants.
    expect(await count({ organizationId: orgA }, "FROM organization")).toBe(1);
  });
});

describe("organization switcher", () => {
  it("shows a person their own organizations and memberships without a tenant", async () => {
    expect(await count({ userId: userBoth }, "FROM organization")).toBe(2);
    expect(await count({ userId: userBoth }, "FROM membership")).toBe(2);
    expect(await count({ userId: userA }, "FROM organization")).toBe(1);
    expect(await count({ userId: randomUUID() }, "FROM organization")).toBe(0);
  });

  it("does not widen what a chosen tenant can see in tenant-scoped tables", async () => {
    const context = { organizationId: orgA, userId: userBoth };
    expect(await count(context, "FROM audit_log")).toBe(1);
    expect(await count(context, "FROM membership_role")).toBe(1);
    expect(await count(context, "FROM audit_log WHERE organization_id = $1", [orgB])).toBe(0);
  });
});

describe("own role assignments across organizations", () => {
  // Fresh organizations, so the counts of the other tests stay as they are.
  const orgC = randomUUID();
  const orgD = randomUUID();
  const userX = randomUUID();
  const userY = randomUUID();

  beforeAll(async () => {
    await seedOrganization(orgC, userX, randomUUID(), "Organization C");
    await seedOrganization(orgD, userY, randomUUID(), "Organization D");
    // X is also a member of D, with the role sales.
    await run({ organizationId: orgD, userId: userX }, async (c) => {
      const inserted = await c.query<{ id: string }>(
        "INSERT INTO membership (organization_id, user_id, status) VALUES ($1, $2, 'active') RETURNING id",
        [orgD, userX],
      );
      await c.query(
        "INSERT INTO membership_role (organization_id, membership_id, role_key) VALUES ($1, $2, 'sales')",
        [orgD, inserted.rows[0]?.id],
      );
    });
  });

  async function roles(context: TenantContext): Promise<string[]> {
    const result = await run(context, (c) =>
      c.query<{ organization_id: string; role_key: string }>(
        "SELECT organization_id, role_key FROM membership_role ORDER BY role_key, organization_id",
      ),
    );
    // Sorted here: the organization ids are random, so the database order of equal roles is not stable.
    return result.rows.map((row) => `${row.role_key}@${row.organization_id}`).sort();
  }

  it("shows a person their own roles in every organization without a tenant", async () => {
    expect(await roles({ userId: userX })).toEqual([`admin@${orgC}`, `sales@${orgD}`].sort());
  });

  it("does not show other people's roles to them, even in a shared organization", async () => {
    expect(await roles({ userId: userY })).toEqual([`admin@${orgD}`]);
  });

  it("adds the tenant's roles to the person's own when the tenant is chosen", async () => {
    // The two rules combine: everything of tenant D, plus X's own role in C. Code that reads
    // membership_role under a tenant must therefore still filter by organization or membership.
    expect(await roles({ organizationId: orgD, userId: userX })).toEqual(
      [`admin@${orgC}`, `admin@${orgD}`, `sales@${orgD}`].sort(),
    );
  });

  it("shows a person without roles of their own only the tenant's", async () => {
    const outsider = randomUUID();
    await run({ userId: outsider }, (c) =>
      c.query("INSERT INTO app_user (id, email, display_name) VALUES ($1, $2, 'Outsider')", [
        outsider,
        `${outsider}@example.com`,
      ]),
    );
    // No membership in D: with D as tenant the person sees D's roles only if the application chose D,
    // which it must not do for a non-member. The database alone does not stop that; the access guard does.
    expect(await roles({ organizationId: orgD, userId: outsider })).toEqual(
      [`admin@${orgD}`, `sales@${orgD}`].sort(),
    );
    expect(await roles({ userId: outsider })).toEqual([]);
  });

  it("gives no write access: roles can only be assigned inside the current tenant", async () => {
    await expectPgError(
      run({ userId: userX }, (c) =>
        c.query(
          "INSERT INTO membership_role (organization_id, membership_id, role_key) SELECT organization_id, id, 'dispatcher' FROM membership WHERE user_id = $1 AND organization_id = $2",
          [userX, orgC],
        ),
      ),
      "42501",
    );
  });
});

describe("app_user self-service", () => {
  it("lets a person change only their own row", async () => {
    const context = { organizationId: orgA, userId: userA };
    await run(context, async (c) => {
      const own = await c.query("UPDATE app_user SET display_name = 'Renamed' WHERE id = $1", [
        userA,
      ]);
      const other = await c.query("UPDATE app_user SET display_name = 'Renamed' WHERE id = $1", [
        userBoth,
      ]);
      expect([own.rowCount, other.rowCount]).toEqual([1, 0]);
    });
  });

  it("lets a person register only themselves", async () => {
    const stranger = randomUUID();
    await expectPgError(
      run({ userId: userA }, (c) =>
        c.query(
          "INSERT INTO app_user (id, email, display_name) VALUES ($1, 'x@example.com', 'x')",
          [stranger],
        ),
      ),
      "42501",
    );
  });
});

describe("tenant context handling", () => {
  it("does not leak the tenant to the next user of the same connection", async () => {
    const singleConnection = new pg.Pool({ connectionString: testDb.appUrl, max: 1 });
    try {
      await withTenant(singleConnection, { organizationId: orgA, userId: userA }, ({ client }) =>
        client.query("SELECT 1"),
      );
      const after = await singleConnection.query<{ org: string | null; n: number }>(
        "SELECT nullif(current_setting('app.organization_id', true), '') AS org, (SELECT count(*)::int FROM organization) AS n",
      );
      expect(after.rows[0]).toEqual({ org: null, n: 0 });
    } finally {
      await singleConnection.end();
    }
  });

  it("rolls back everything when the callback throws", async () => {
    const id = randomUUID();
    await expect(
      run({ organizationId: id }, async (c) => {
        await c.query(
          "INSERT INTO organization (id, name, slug, timezone) VALUES ($1, 'Temp', $2, 'UTC')",
          [id, `org-${id}`],
        );
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(await count({ organizationId: id }, "FROM organization")).toBe(0);
  });

  it("rejects values that are not UUIDs before touching the database", async () => {
    await expect(
      run({ organizationId: "x'; DROP TABLE organization; --" }, () => Promise.resolve(1)),
    ).rejects.toThrow(TypeError);
    await expect(run({ userId: "not-a-uuid" }, () => Promise.resolve(1))).rejects.toThrow(
      TypeError,
    );
  });
});

describe("guards for future tables", () => {
  it("every table in schema public enables and forces RLS, unless explicitly allowed", async () => {
    const tables = await testDb.ownerPool.query<{
      relname: string;
      relrowsecurity: boolean;
      relforcerowsecurity: boolean;
    }>(
      `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')`,
    );
    const names = tables.rows.map((row) => row.relname);
    expect(names).toEqual(expect.arrayContaining(["organization", "membership", "audit_log"]));

    const unprotected = tables.rows
      .filter((row) => !TABLES_WITHOUT_RLS.has(row.relname))
      .filter((row) => !(row.relrowsecurity && row.relforcerowsecurity))
      .map((row) => row.relname);
    expect(unprotected, "tables missing ENABLE/FORCE ROW LEVEL SECURITY").toEqual([]);
  });

  it("every protected table has policies, and all policies apply to loadlane_app only", async () => {
    const policies = await testDb.ownerPool.query<{ tablename: string; roles: string[] }>(
      "SELECT tablename, roles::text[] AS roles FROM pg_policies WHERE schemaname = 'public'",
    );
    const tablesWithPolicies = new Set(policies.rows.map((row) => row.tablename));
    for (const table of [
      "organization",
      "app_user",
      "membership",
      "membership_role",
      "audit_log",
    ]) {
      expect(tablesWithPolicies.has(table), table).toBe(true);
    }
    for (const policy of policies.rows)
      expect(policy.roles, policy.tablename).toEqual(["loadlane_app"]);
  });

  it("the application role is neither superuser nor allowed to bypass RLS, and owns nothing", async () => {
    const role = await testDb.ownerPool.query<Record<string, boolean>>(
      "SELECT rolsuper, rolbypassrls, rolcreaterole, rolcreatedb FROM pg_roles WHERE rolname = 'loadlane_app'",
    );
    expect(role.rows[0]).toEqual({
      rolsuper: false,
      rolbypassrls: false,
      rolcreaterole: false,
      rolcreatedb: false,
    });
    const owned = await testDb.ownerPool.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM pg_tables WHERE schemaname = 'public' AND tableowner = 'loadlane_app'",
    );
    expect(owned.rows[0]?.n).toBe(0);
  });
});

describe("transports", () => {
  it("cannot point at a customer, carrier or location of another organization", async () => {
    const foreign = await run({ organizationId: orgB }, (c) =>
      c.query<{ id: string }>("SELECT id FROM customer"),
    );
    const foreignCustomer = foreign.rows[0]?.id;
    // The tenant check passes (own organization id), the composite foreign key refuses the foreign customer.
    await expectPgError(
      run({ organizationId: orgA, userId: userA }, (c) =>
        c.query(
          "INSERT INTO transport (organization_id, number, customer_id, created_by_user_id) VALUES ($1, 99, $2, $3)",
          [orgA, foreignCustomer, userA],
        ),
      ),
      "23503",
    );
    const foreignLocation = (
      await run({ organizationId: orgB }, (c) => c.query<{ id: string }>("SELECT id FROM location"))
    ).rows[0]?.id;
    const ownTransport = (
      await run({ organizationId: orgA }, (c) =>
        c.query<{ id: string }>("SELECT id FROM transport"),
      )
    ).rows[0]?.id;
    await expectPgError(
      run({ organizationId: orgA, userId: userA }, (c) =>
        c.query(
          "INSERT INTO stop (organization_id, transport_id, sequence, type, location_id, window_start, window_end) VALUES ($1, $2, 2, 'delivery', $3, now(), now())",
          [orgA, ownTransport, foreignLocation],
        ),
      ),
      "23503",
    );
  });

  it("refuses a transport past the carrier rule and a window that ends before it starts", async () => {
    const ownCustomer = (
      await run({ organizationId: orgA }, (c) => c.query<{ id: string }>("SELECT id FROM customer"))
    ).rows[0]?.id;
    await expectPgError(
      run({ organizationId: orgA, userId: userA }, (c) =>
        c.query(
          "INSERT INTO transport (organization_id, number, customer_id, created_by_user_id, status) VALUES ($1, 98, $2, $3, 'in_transit')",
          [orgA, ownCustomer, userA],
        ),
      ),
      "23514",
    );
    const ownTransport = (
      await run({ organizationId: orgA }, (c) =>
        c.query<{ id: string }>("SELECT id FROM transport"),
      )
    ).rows[0]?.id;
    const ownLocation = (
      await run({ organizationId: orgA }, (c) => c.query<{ id: string }>("SELECT id FROM location"))
    ).rows[0]?.id;
    await expectPgError(
      run({ organizationId: orgA, userId: userA }, (c) =>
        c.query(
          "INSERT INTO stop (organization_id, transport_id, sequence, type, location_id, window_start, window_end) VALUES ($1, $2, 2, 'delivery', $3, now(), now() - interval '1 hour')",
          [orgA, ownTransport, ownLocation],
        ),
      ),
      "23514",
    );
  });

  it("keeps the event history append-only, even for the owner", async () => {
    await expectPgError(
      run({ organizationId: orgA }, (c) => c.query("UPDATE transport_event SET note = 'x'")),
      "42501",
    );
    await expectPgError(
      testDb.ownerPool.query("DELETE FROM transport_event WHERE organization_id = $1", [orgA]),
      "23001",
    );
  });
});
