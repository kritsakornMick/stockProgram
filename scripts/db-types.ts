import "./lib/load-env";

import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { assertDevEnvironment } from "./lib/guard";
import { runSupabase } from "./lib/supabase-cli";

// Generates src/types/database.ts from the dev project's schema, then formats it.
// Reads the schema straight from the dev database (SUPABASE_DB_URL), so no `supabase login`
// is needed.

assertDevEnvironment();

const OUTPUT = path.resolve("src", "types", "database.ts");
const dbUrl = process.env.SUPABASE_DB_URL ?? "";

const result = runSupabase(
  [
    "gen",
    "types",
    "typescript",
    "--db-url",
    dbUrl,
    "--schema",
    "public",
  ],
  {
    stdio: ["inherit", "pipe", "inherit"],
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  },
);

const output = typeof result.stdout === "string" ? result.stdout : "";
if (result.status !== 0 || output.trim() === "") {
  console.error(
    "Type generation failed. Check SUPABASE_DB_URL and your network connection.",
  );
  process.exit(1);
}

mkdirSync(path.dirname(OUTPUT), { recursive: true });
writeFileSync(OUTPUT, output, "utf8");

const prettierCli = path.resolve(
  "node_modules",
  "prettier",
  "bin",
  "prettier.cjs",
);
const format = spawnSync(process.execPath, [prettierCli, "--write", OUTPUT], {
  stdio: "inherit",
});
if (format.status !== 0) process.exit(format.status ?? 1);

console.log("Wrote src/types/database.ts");
