// Brings the database up to date: makes the user the web app signs in with, then runs every file of
// db/migrations that has not run yet, each in its own transaction. Safe to run again and again (it
// runs each time the system starts).
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import pg from "pg";

const FOLDER = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "migrations",
);

/** @param {{ ownerUrl: string, appPassword: string, log?: (line: string) => void }} options */
export async function migrate({ ownerUrl, appPassword, log = () => {} }) {
  const client = new pg.Client({ connectionString: ownerUrl });
  await client.connect();
  try {
    // One migration run at a time, even if two containers start together.
    await client.query("select pg_advisory_lock(727200)");
    const { rows: role } = await client.query(
      "select 1 from pg_roles where rolname = 'stock_app'",
    );
    const { rows: statement } = await client.query(
      "select format($1, $2::text) as sql",
      [
        `${role.length > 0 ? "alter" : "create"} role stock_app with login nosuperuser nocreatedb nocreaterole password %L`,
        appPassword,
      ],
    );
    await client.query(statement[0].sql);
    await client.query(
      "create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())",
    );
    const { rows: done } = await client.query(
      "select name from schema_migrations",
    );
    const applied = new Set(done.map((row) => row.name));
    const files = (await readdir(FOLDER))
      .filter((name) => name.endsWith(".sql"))
      .sort();
    for (const file of files) {
      if (applied.has(file)) continue;
      await client.query("begin");
      try {
        await client.query(await readFile(path.join(FOLDER, file), "utf8"));
        await client.query("insert into schema_migrations (name) values ($1)", [
          file,
        ]);
        await client.query("commit");
      } catch (error) {
        await client.query("rollback");
        throw error;
      }
      log(`ลงฐานข้อมูลแล้ว: ${file}`);
    }
    log("ฐานข้อมูลพร้อมใช้งาน");
  } finally {
    await client.end();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { DATABASE_OWNER_URL, APP_DB_PASSWORD } = process.env;
  if (!DATABASE_OWNER_URL || !APP_DB_PASSWORD) {
    console.error(
      "ต้องตั้งค่า DATABASE_OWNER_URL และ APP_DB_PASSWORD (ดู docs/INSTALL.md)",
    );
    process.exit(1);
  }
  await migrate({
    ownerUrl: DATABASE_OWNER_URL,
    appPassword: APP_DB_PASSWORD,
    log: (line) => console.log(line),
  });
}
