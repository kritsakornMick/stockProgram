import "server-only";

import pg from "pg";

// The one connection pool to PostgreSQL. The app signs in as stock_app, which can read, but can
// change stock only through post_stock() (db/migrations).

// Values come back as plain text and numbers, ready to hand to a screen: a date stays YYYY-MM-DD
// (never shifted by a time zone), a moment is ISO 8601, counts and sums are numbers.
pg.types.setTypeParser(pg.types.builtins.DATE, (value) => value);
pg.types.setTypeParser(pg.types.builtins.TIMESTAMPTZ, (value) =>
  new Date(value).toISOString(),
);
pg.types.setTypeParser(pg.types.builtins.INT8, Number);
pg.types.setTypeParser(pg.types.builtins.NUMERIC, Number);

declare global {
  // Kept across hot reloads in development, so each reload does not open a new pool.
  var stockPool: pg.Pool | undefined;
}

function pool(): pg.Pool {
  if (!globalThis.stockPool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error("DATABASE_URL is not set");
    globalThis.stockPool = new pg.Pool({
      connectionString,
      max: 10,
      connectionTimeoutMillis: 10_000,
      statement_timeout: 30_000,
    });
    // An idle connection that drops (the database restarted) must not stop the web app.
    globalThis.stockPool.on("error", () => {});
  }
  return globalThis.stockPool;
}

export async function query<Row extends object>(
  sql: string,
  values: unknown[] = [],
): Promise<Row[]> {
  const result = await pool().query(sql, values);
  return result.rows as Row[];
}

export type Tx = typeof query;

// Everything inside either happens together or not at all.
export async function transaction<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
  const client = await pool().connect();
  try {
    await client.query("begin");
    const result = await work(
      async <Row extends object>(sql: string, values: unknown[] = []) =>
        (await client.query(sql, values)).rows as Row[],
    );
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
