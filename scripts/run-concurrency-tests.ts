import "./lib/load-env";

import { readdirSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { PINNED_FEATURES, withAppSettings } from "./lib/app-settings";
import { connectDb } from "./lib/db";
import { assertDevEnvironment } from "./lib/guard";

// Concurrency tests (docs/STANDARDS.md §8): parallel RPC calls against the dev project as the
// seeded staff user. Every file in tests/concurrency/*.test.ts registers its tests with
// defineTest(); they run one after the other (each one is parallel inside).

assertDevEnvironment();

const TESTS_DIR = path.resolve("tests", "concurrency");

type Support = {
  registry: { name: string; run: () => Promise<void> }[];
  removeLeftovers: () => Promise<void>;
};

async function main() {
  const files = readdirSync(TESTS_DIR)
    .filter((name) => name.endsWith(".test.ts"))
    .sort();
  if (files.length === 0) {
    console.error("No concurrency test files found in tests/concurrency.");
    process.exit(1);
  }

  const support = (await import(
    pathToFileURL(path.join(TESTS_DIR, "support.ts")).href
  )) as Support;
  for (const file of files) {
    await import(pathToFileURL(path.join(TESTS_DIR, file)).href);
  }

  // A crashed earlier run may have left TEST-CONC-... fixtures behind.
  await support.removeLeftovers();

  // The tests are written for the feature switches ON, whatever the owner set under
  // /admin/settings; the owner's values are put back afterwards.
  let failed = 0;
  const settingsDb = await connectDb();
  try {
    await withAppSettings(settingsDb, PINNED_FEATURES, async () => {
      for (const test of support.registry) {
        const started = Date.now();
        try {
          await test.run();
          console.log(`PASS  ${test.name} (${Date.now() - started} ms)`);
        } catch (error) {
          failed += 1;
          console.log(
            `FAIL  ${test.name}
      ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
    });
  } finally {
    await settingsDb.end();
  }
  await support.removeLeftovers();

  const total = support.registry.length;
  console.log(`\n${total - failed} passed, ${failed} failed, ${total} total`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((error: unknown) => {
  console.error(
    `Concurrency runner crashed: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(1);
});
