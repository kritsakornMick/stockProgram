import "./lib/load-env";

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

import pg from "pg";

import {
  buildRestoreArgs,
  checkRestoreTarget,
  describeTarget,
  findPgTool,
  SUPABASE_ROLES,
} from "./lib/pg-tools";

// `npm run db:restore -- <file> --target <url>`: restores a backup made by db:backup into ANOTHER
// PostgreSQL database (a local server, or a Thai VPS during the move: docs/portability.md).
// It refuses to write into the dev project or into any hosted Supabase database. It never uses
// SUPABASE_DB_URL for writing: the target is always given on the command line.

function readArguments(
  argv: string[],
): { file: string; target: string } | null {
  const positional: string[] = [];
  let target = "";
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index] as string;
    if (argument === "--target") {
      target = argv[index + 1] ?? "";
      index += 1;
    } else if (argument.startsWith("--target=")) {
      target = argument.slice("--target=".length);
    } else {
      positional.push(argument);
    }
  }
  const file = positional[0];
  if (!file || !target || positional.length !== 1) return null;
  return { file, target };
}

async function prepareTarget(target: string): Promise<void> {
  const client = new pg.Client({ connectionString: target });
  await client.connect();
  try {
    // The policies, functions and views refer to these roles and to the "extensions" schema.
    for (const role of SUPABASE_ROLES) {
      await client.query(
        `do $$ begin
           if not exists (select 1 from pg_roles where rolname = '${role}') then
             create role ${role} nologin;
           end if;
         end $$`,
      );
    }
    await client.query("create schema if not exists extensions");
    await client.query(
      "create extension if not exists pgcrypto with schema extensions",
    );
  } finally {
    await client.end();
  }
}

async function main() {
  const parsed = readArguments(process.argv.slice(2));
  if (!parsed) {
    console.error(
      "Usage: npm run db:restore -- <backup file> --target <postgres://...>",
    );
    process.exit(1);
  }

  const check = checkRestoreTarget(parsed.target);
  if (!check.ok) {
    console.error(`Refusing to restore: ${check.reason}.`);
    process.exit(1);
  }

  const file = path.resolve(parsed.file);
  if (!existsSync(file)) {
    console.error(`Backup file not found: ${parsed.file}`);
    process.exit(1);
  }

  const pgRestore = findPgTool("pg_restore");
  if (!pgRestore) {
    console.error(
      "pg_restore was not found. Install the PostgreSQL client tools or set PG_BIN_DIR. See docs/portability.md.",
    );
    process.exit(1);
  }

  console.log(`Restoring into ${describeTarget(parsed.target)} ...`);
  await prepareTarget(parsed.target);
  const result = spawnSync(pgRestore, buildRestoreArgs(parsed.target, file), {
    stdio: ["ignore", "inherit", "inherit"],
  });
  if (result.status !== 0) {
    console.error(
      "pg_restore failed. Because it runs in one transaction, nothing was restored.",
    );
    process.exit(result.status ?? 1);
  }
  console.log("Restore finished.");
}

main().catch((error: unknown) => {
  console.error(
    `Restore failed: ${error instanceof Error ? error.message : "unknown error"}`,
  );
  process.exit(1);
});
