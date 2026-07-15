const { Client } = require("pg");
const fs = require("fs");
const path = require("path");
require("dotenv").config();

const MIGRATIONS_DIR = path.join(__dirname, "migrations");
const TENANT_NAME_REGEX = /^[a-z0-9_]{1,63}$/;

function quoteIdent(id) {
  return `"${id.replace(/"/g, '""')}"`;
}

async function getTenantSchemas(client) {
  const { rows } = await client.query(`
    SELECT schema_name FROM information_schema.schemata
    WHERE schema_name NOT IN ('public', 'information_schema')
      AND schema_name NOT LIKE 'pg\\_%'
    ORDER BY schema_name
  `);
  return rows.map((r) => r.schema_name);
}

async function ensureMigrationsTable(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
}

async function runMigrationsForTenant(client, tenant, files) {
  if (!TENANT_NAME_REGEX.test(tenant)) {
    throw new Error(`Invalid tenant name: "${tenant}"`);
  }

  await client.query(`SET search_path TO ${quoteIdent(tenant)}, public`);
  await ensureMigrationsTable(client);

  const { rows } = await client.query(`SELECT name FROM schema_migrations`);
  const applied = new Set(rows.map((r) => r.name));

  for (const file of files) {
    if (applied.has(file)) {
      continue;
    }

    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
    console.log(`  [${tenant}] applying ${file}...`);

    try {
      await client.query("BEGIN");
      await client.query(sql);
      await client.query(`INSERT INTO schema_migrations (name) VALUES ($1)`, [file]);
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw new Error(`Migration "${file}" failed for tenant "${tenant}": ${err.message}`);
    }
  }
}

async function main() {
  const arg = process.argv[2];
  if (!arg) {
    console.error("Usage: node migrate.js <tenant_name>|--all");
    process.exit(1);
  }

  if (!fs.existsSync(MIGRATIONS_DIR)) {
    console.log("No migrations directory found, nothing to do.");
    return;
  }

  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  const client = new Client({
    connectionString:
      process.env.DATABASE_URL ||
      `postgresql://${process.env.DB_USER}:${process.env.DB_PASSWORD}@${process.env.DB_HOST}:${process.env.DB_PORT}/${process.env.DB_DATABASE}`,
  });
  await client.connect();

  try {
    const tenants = arg === "--all" ? await getTenantSchemas(client) : [arg];

    for (const tenant of tenants) {
      console.log(`Running migrations for tenant "${tenant}"...`);
      await runMigrationsForTenant(client, tenant, files);
    }

    console.log("All migrations applied successfully.");
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
