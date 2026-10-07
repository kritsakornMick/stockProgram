import pg from "pg";

// Opens a direct Postgres connection for scripts. Callers must run assertDevEnvironment() first.
export async function connectDb(): Promise<pg.Client> {
  const connectionString = process.env.SUPABASE_DB_URL;
  if (!connectionString) throw new Error("SUPABASE_DB_URL is not set");

  const client = new pg.Client({
    connectionString,
    statement_timeout: 30_000,
    // Traffic is encrypted, but the Supabase pooler certificate is signed by Supabase's own
    // CA, which Node does not trust by default. Verifying it would need that CA file
    // (see docs/phase-0-report.md, "Known limitations"). Dev database only.
    ssl: { rejectUnauthorized: false },
  });
  await client.connect();
  return client;
}
