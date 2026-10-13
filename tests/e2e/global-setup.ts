import { chromium, type FullConfig } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";

import { assertDevEnvironment } from "../../scripts/lib/guard";
import { loginAs } from "./helpers";
import { AUTH_DIR, storageStatePath } from "./auth-state";
import { pinFeatureSwitches } from "./feature-switches";

// E2E runs against the dev database; refuse to start against anything else. Then every seed
// user signs in once and the session is saved, so tests start signed in (the admin's TOTP step
// is exercised separately in auth.spec.ts).
export default async function globalSetup(config: FullConfig) {
  assertDevEnvironment();
  await pinFeatureSwitches();
  mkdirSync(path.resolve(AUTH_DIR), { recursive: true });

  const baseURL = config.projects[0]?.use.baseURL ?? "http://localhost:3000";
  const browser = await chromium.launch();
  try {
    for (const role of [
      "ADMIN",
      "STAFF",
      "CUSTOMER_A",
      "CUSTOMER_B",
      "CUSTOMER_BRAND",
    ] as const) {
      const context = await browser.newContext({ baseURL });
      const page = await context.newPage();
      await loginAs(page, role);
      await context.storageState({ path: storageStatePath(role) });
      await context.close();
    }
  } finally {
    await browser.close();
  }
}
