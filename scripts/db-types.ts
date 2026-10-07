import "./lib/load-env";

import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { assertDevEnvironment } from "./lib/guard";
import { runSupabase } from "./lib/supabase-cli";

// Generates src/types/database.ts from the dev project's schema, then formats it.
// Uses the Supabase Management API, so it needs a one-time `npx supabase login`
// with the account that owns the dev project.

assertDevEnvironment();

const OUTPUT = path.resolve("src", "types", "database.ts");
const projectRef = process.env.SUPABASE_DEV_PROJECT_REF ?? "";

const result = runSupabase(
  [
    "gen",
    "types",
    "typescript",
    "--project-id",
    projectRef,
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
    "Type generation failed. If the error mentions an access token, run `npx supabase login` first.",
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
