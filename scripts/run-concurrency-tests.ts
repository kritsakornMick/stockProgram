import "./lib/load-env";

import { existsSync, readdirSync } from "node:fs";
import path from "node:path";

import { assertDevEnvironment } from "./lib/guard";

// Concurrency tests (parallel RPC calls against dev) arrive with stock RPCs in a later phase.

assertDevEnvironment();

const TESTS_DIR = path.resolve("tests", "concurrency");
const files = existsSync(TESTS_DIR)
  ? readdirSync(TESTS_DIR).filter((name) => name.endsWith(".test.ts"))
  : [];

if (files.length === 0) {
  console.log("No concurrency tests yet.");
  process.exit(0);
}

console.error(
  `Found ${files.length} concurrency test file(s) but no runner is implemented yet.`,
);
process.exit(1);
