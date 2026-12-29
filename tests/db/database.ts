import { randomUUID } from "node:crypto";

import pg from "pg";

import { migrate } from "../../db/migrate.mjs";

// Every test run makes its own empty database next to the one in TEST_DATABASE_URL (the owner's
// address) and drops it at the end, so nothing real is ever touched.
const OWNER_URL =
  process.env.TEST_DATABASE_URL ??
  "postgres://stock_owner:owner-dev@127.0.0.1:55432/stock";
const APP_PASSWORD = "app-test";

export async function createTestDatabase() {
  const name = `stock_test_${randomUUID().slice(0, 8)}`;
  const server = new pg.Client({ connectionString: OWNER_URL });
  await server.connect();
  await server.query(`create database ${name}`);
  const url = new URL(OWNER_URL);
  url.pathname = `/${name}`;
  const { rows } = await server.query(
    "select rolpassword from pg_authid where rolname = 'stock_app'",
  );
  await migrate({ ownerUrl: url.href, appPassword: APP_PASSWORD });

  const owner = new pg.Pool({ connectionString: url.href });
  const appUrl = new URL(url);
  appUrl.username = "stock_app";
  appUrl.password = APP_PASSWORD;
  const app = new pg.Pool({ connectionString: appUrl.href, max: 10 });

  // Dropping the database below cuts connections that are still closing: that is not a failure.
  for (const pool of [owner, app]) pool.on("error", () => {});

  return {
    owner,
    app,
    async close() {
      await Promise.all([owner.end(), app.end()]);
      await server.query(`drop database ${name} with (force)`);
      // The stock_app user belongs to the whole server: put its password back.
      if (rows[0]?.rolpassword) {
        await server.query(
          `alter role stock_app password '${rows[0].rolpassword}'`,
        );
      }
      await server.end();
    },
  };
}
