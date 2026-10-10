import "./lib/load-env";

import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, statSync } from "node:fs";
import path from "node:path";

import { connectDb } from "./lib/db";
import { assertDevEnvironment } from "./lib/guard";
import {
  backupFileName,
  buildDumpArgs,
  findPgTool,
  isToolCompatible,
  parseToolMajorVersion,
  serverMajorVersion,
} from "./lib/pg-tools";

// `npm run db:backup`: a pg_dump of the public and auth schemas of the dev database into
// backups/ (gitignored), named with the time. Behind the dev guard like every script that touches
// a database. Needs the PostgreSQL client tools (docs/portability.md, "Backups").

assertDevEnvironment();

async function main() {
  const connectionString = process.env.SUPABASE_DB_URL ?? "";

  const pgDump = findPgTool("pg_dump");
  if (!pgDump) {
    console.error(
      "pg_dump was not found. Install the PostgreSQL client tools (version 17 or newer) or set PG_BIN_DIR to their bin folder. See docs/portability.md.",
    );
    process.exit(1);
  }

  const version = spawnSync(pgDump, ["--version"], { encoding: "utf8" });
  const toolMajor = parseToolMajorVersion(version.stdout ?? "");
  const db = await connectDb();
  let serverMajor: number;
  try {
    const result = await db.query<{ v: string }>("show server_version_num");
    serverMajor = serverMajorVersion(result.rows[0]?.v ?? "0");
  } finally {
    await db.end();
  }
  if (toolMajor === null || !isToolCompatible(toolMajor, serverMajor)) {
    console.error(
      `pg_dump is version ${toolMajor ?? "unknown"} but the server is version ${serverMajor}. Install client tools of version ${serverMajor} or newer.`,
    );
    process.exit(1);
  }

  const dir = path.resolve("backups");
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, backupFileName(new Date()));

  // No shell: the connection string (it holds the password) is passed as one argument and is
  // never echoed. pg_dump writes its own errors to stderr without the password.
  const result = spawnSync(pgDump, buildDumpArgs(connectionString, file), {
    stdio: ["ignore", "inherit", "inherit"],
  });
  if (result.status !== 0) {
    console.error("pg_dump failed. No backup was kept.");
    process.exit(result.status ?? 1);
  }
  chmodSync(file, 0o600);
  const megabytes = (statSync(file).size / (1024 * 1024)).toFixed(1);
  console.log(
    `Backup written: ${path.relative(process.cwd(), file)} (${megabytes} MB)`,
  );
}

main().catch((error: unknown) => {
  console.error(
    `Backup failed: ${error instanceof Error ? error.message : "unknown error"}`,
  );
  process.exit(1);
});
