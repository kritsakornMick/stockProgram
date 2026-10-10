import { existsSync, readdirSync } from "node:fs";
import path from "node:path";

// Helpers for `npm run db:backup` and `npm run db:restore` (Phase 4 Task 0, portability pack).
// Everything here is pure or only looks at the file system, so it is unit-tested without a
// database. Nothing in this module prints a connection string: it holds the database password.

type Env = Record<string, string | undefined>;

// The directories where a PostgreSQL install usually puts pg_dump / pg_restore.
function candidateBinDirs(env: Env, platform: string): string[] {
  const dirs: string[] = [];
  if (env.PG_BIN_DIR) dirs.push(env.PG_BIN_DIR);
  dirs.push(...(env.PATH ?? "").split(path.delimiter).filter(Boolean));
  if (platform === "win32") {
    const root = path.join(
      env.ProgramFiles ?? "C:\\Program Files",
      "PostgreSQL",
    );
    if (existsSync(root)) {
      const versions = readdirSync(root).sort((a, b) => Number(b) - Number(a));
      for (const version of versions) {
        dirs.push(path.join(root, version, "bin"));
      }
    }
  } else {
    dirs.push("/usr/lib/postgresql/17/bin", "/opt/homebrew/opt/libpq/bin");
  }
  return dirs;
}

// Returns the full path of a PostgreSQL client tool (for example "pg_dump"), or null.
export function findPgTool(
  name: "pg_dump" | "pg_restore",
  env: Env = process.env,
  platform: string = process.platform,
): string | null {
  const file = platform === "win32" ? `${name}.exe` : name;
  for (const dir of candidateBinDirs(env, platform)) {
    const full = path.join(dir, file);
    if (existsSync(full)) return full;
  }
  return null;
}

// "pg_dump (PostgreSQL) 17.2" -> 17. Null when the text is not a version line.
export function parseToolMajorVersion(output: string): number | null {
  const match = /\(PostgreSQL\)\s+(\d+)/.exec(output);
  return match ? Number(match[1]) : null;
}

// server_version_num 170004 -> 17.
export function serverMajorVersion(versionNum: string | number): number {
  return Math.floor(Number(versionNum) / 10000);
}

// pg_dump refuses to dump a server that is newer than itself.
export function isToolCompatible(
  toolMajor: number,
  serverMajor: number,
): boolean {
  return toolMajor >= serverMajor;
}

// fulfillment-20261010-141530.dump (UTC, so the order of the names is the order in time).
export function backupFileName(now: Date): string {
  const iso = now.toISOString(); // 2026-10-10T14:15:30.123Z
  const day = iso.slice(0, 10).replaceAll("-", "");
  const time = iso.slice(11, 19).replaceAll(":", "");
  return `fulfillment-${day}-${time}.dump`;
}

// A custom-format dump (compressed, restorable with pg_restore) of the two schemas that matter:
// the application (public) and the users (auth). No owners and no grants: the target database has
// its own roles (docs/portability.md, "grants").
export function buildDumpArgs(
  connectionString: string,
  outFile: string,
): string[] {
  return [
    "--format=custom",
    "--schema=public",
    "--schema=auth",
    "--no-owner",
    "--no-acl",
    `--file=${outFile}`,
    `--dbname=${connectionString}`,
  ];
}

export function buildRestoreArgs(
  connectionString: string,
  file: string,
): string[] {
  return [
    "--no-owner",
    "--no-acl",
    "--single-transaction",
    `--dbname=${connectionString}`,
    file,
  ];
}

export type TargetCheck = { ok: true } | { ok: false; reason: string };

// db:restore must never write into the dev project (or any hosted Supabase project: a restore
// into one of those is a deliberate production operation that the owner approves first).
export function checkRestoreTarget(
  target: string,
  env: Env = process.env,
): TargetCheck {
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    return { ok: false, reason: "the target is not a valid postgres:// URL" };
  }
  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
    return { ok: false, reason: "the target must start with postgres://" };
  }
  const readable = decodeURIComponent(
    `${url.username}@${url.host}${url.pathname}`,
  );
  const ref = env.SUPABASE_DEV_PROJECT_REF?.trim();
  if (ref && readable.includes(ref)) {
    return {
      ok: false,
      reason: "the target is the dev project; db:restore never writes there",
    };
  }
  const devUrl = env.SUPABASE_DB_URL?.trim();
  if (devUrl && devUrl === target.trim()) {
    return {
      ok: false,
      reason: "the target is the same database as SUPABASE_DB_URL",
    };
  }
  if (/\.supabase\.(co|com)$/i.test(url.hostname)) {
    return {
      ok: false,
      reason:
        "the target is a hosted Supabase database; restoring there is a production operation to do by hand after asking the owner",
    };
  }
  return { ok: true };
}

// Host, port and database name for messages (never the user name or the password).
export function describeTarget(connectionString: string): string {
  try {
    const url = new URL(connectionString);
    return `${url.hostname}:${url.port || "5432"}${url.pathname}`;
  } catch {
    return "(unreadable URL)";
  }
}

// Roles that the restored policies and functions refer to. A plain PostgreSQL server does not have
// them; Supabase always does. Created (if missing) on the restore target before pg_restore runs.
export const SUPABASE_ROLES = [
  "anon",
  "authenticated",
  "service_role",
  "supabase_auth_admin",
] as const;
