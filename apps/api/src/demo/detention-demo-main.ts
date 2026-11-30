import { createAppPool } from "@loadlane/db";
import pg from "pg";
import { loadApiConfig, loadEnvFileIfPresent } from "../config/env.ts";
import { seedDetentionDemo } from "./detention-demo-seed.ts";

// Development tool: switches Loadlane Detention on for one organization and fills it with labeled\n// sample data (see detention-demo-seed.ts).
// The owner connection is used only to find the organization and one active member; all data is
// written through the application connection under row-level security.

loadEnvFileIfPresent();
if (process.env["NODE_ENV"] === "production") {
  console.error("The demo data command never runs with NODE_ENV=production.");
  process.exit(1);
}
const config = loadApiConfig(process.env);
const ownerUrl = process.env["DATABASE_URL"];
if (!ownerUrl) {
  console.error("DATABASE_URL is not set.");
  process.exit(1);
}

const owner = new pg.Client({ connectionString: ownerUrl });
await owner.connect();
const slug = process.argv.slice(2).find((argument) => argument !== "--");
const found = await owner.query<{ id: string; slug: string }>(
  slug
    ? "SELECT id, slug FROM organization WHERE slug = $1 AND deleted_at IS NULL"
    : "SELECT id, slug FROM organization WHERE deleted_at IS NULL ORDER BY created_at",
  slug ? [slug] : [],
);
if (found.rows.length !== 1 || !found.rows[0]) {
  console.error(
    found.rows.length === 0
      ? "No organization found. Sign in and create one first."
      : `Several organizations exist. Pass one: ${found.rows.map((row) => row.slug).join(", ")}`,
  );
  await owner.end();
  process.exit(1);
}
const organization = found.rows[0];
const member = await owner.query<{ user_id: string }>(
  "SELECT user_id FROM membership WHERE organization_id = $1 AND status = 'active' ORDER BY created_at LIMIT 1",
  [organization.id],
);
const userId = member.rows[0]?.user_id;
if (!userId) {
  console.error("The organization has no active member.");
  await owner.end();
  process.exit(1);
}

// Loadlane, not the organization, switches the module on: this is the owner connection at work.
await owner.query(
  "UPDATE organization SET enabled_modules = ARRAY(SELECT DISTINCT unnest(enabled_modules || ARRAY['detention'])) WHERE id = $1",
  [organization.id],
);
await owner.end();

const pool = createAppPool(config.databaseUrl);
try {
  const summary = await seedDetentionDemo(pool, { organizationId: organization.id, userId });
  console.log(`Detention demo data added to "${organization.slug}":`, summary);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  await pool.end();
}
