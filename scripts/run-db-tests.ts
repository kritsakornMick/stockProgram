import "./lib/load-env";

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { connectDb } from "./lib/db";
import { assertDevEnvironment } from "./lib/guard";

// Runs every supabase/tests/*.test.sql inside BEGIN ... ROLLBACK on the dev database,
// with _helpers.sql prepended (docs/STANDARDS.md §8). Nothing a test writes is kept.

assertDevEnvironment();

const TESTS_DIR = path.resolve("supabase", "tests");

type FileResult = { failure: string | null; timings: string[] };

async function runFile(helpers: string, file: string): Promise<FileResult> {
  const sql = readFileSync(path.join(TESTS_DIR, file), "utf8");
  const client = await connectDb();
  // A test can report how long something took with `raise notice 'TIMING ...'`; it is printed
  // under the PASS line so a slow run is visible before it becomes a failure.
  const timings: string[] = [];
  client.on("notice", (notice) => {
    if (notice.message?.startsWith("TIMING ")) timings.push(notice.message);
  });
  try {
    await client.query("begin");
    await client.query(helpers);
    await client.query(sql);
    return { failure: null, timings };
  } catch (error) {
    return {
      failure: error instanceof Error ? error.message : String(error),
      timings,
    };
  } finally {
    try {
      await client.query("rollback");
    } finally {
      await client.end();
    }
  }
}

async function main() {
  const helpers = readFileSync(path.join(TESTS_DIR, "_helpers.sql"), "utf8");
  const files = readdirSync(TESTS_DIR)
    .filter((name) => name.endsWith(".test.sql"))
    // An optional argument runs only the files whose name contains it: npm run test:db -- 400
    .filter((name) => !process.argv[2] || name.includes(process.argv[2]))
    .sort();

  if (files.length === 0) {
    console.error("No SQL test files found in supabase/tests.");
    process.exit(1);
  }

  let failed = 0;
  for (const file of files) {
    const { failure, timings } = await runFile(helpers, file);
    if (failure === null) {
      console.log(`PASS  ${file}`);
    } else {
      failed += 1;
      console.log(`FAIL  ${file}\n      ${failure}`);
    }
    for (const timing of timings) console.log(`      ${timing}`);
  }

  console.log(
    `\n${files.length - failed} passed, ${failed} failed, ${files.length} total`,
  );
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((error: unknown) => {
  console.error(
    `DB test runner crashed: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(1);
});
