import { spawnSync, type SpawnSyncOptions } from "node:child_process";
import path from "node:path";

// Runs the project-local Supabase CLI through Node with an argument array. No shell is
// involved, so connection strings are never re-parsed by cmd.exe (which would mangle
// %-encoded passwords) and are never echoed.
export function runSupabase(args: string[], options: SpawnSyncOptions = {}) {
  const cliEntry = path.resolve(
    "node_modules",
    "supabase",
    "dist",
    "supabase.js",
  );
  return spawnSync(process.execPath, [cliEntry, ...args], {
    stdio: "inherit",
    ...options,
  });
}
