import "./lib/load-env";

import { mkdirSync } from "node:fs";
import path from "node:path";

import { chromium, devices, type Browser, type Page } from "@playwright/test";

import { assertDevEnvironment } from "./lib/guard";

// Takes the Phase 3b screenshots (docs/screenshots/phase-3b) at desktop and Pixel 7 width.
//   npx tsx scripts/phase3b-screenshots.ts before   the pages as they were before the simplification
//   npx tsx scripts/phase3b-screenshots.ts after    the same pages after it, plus the new pages
// The dev server must be running on http://localhost:3000 with seeded data (`npm run
// demo:prepare`). Sessions come from tests/e2e/.auth (created by the E2E global setup).

assertDevEnvironment();

const OUT = path.resolve("docs", "screenshots", "phase-3b");
const BASE = "http://localhost:3000";
const state = (name: string) =>
  path.resolve("tests", "e2e", ".auth", `${name}.json`);

type Mode = "desktop" | "mobile";

type Shot = { name: string; path: string; session: string; after?: boolean };

const SHOTS: Shot[] = [
  { name: "dashboard", path: "/dashboard", session: "staff" },
  { name: "stock", path: "/stock", session: "staff" },
  { name: "products", path: "/products", session: "staff" },
  { name: "receiving", path: "/receiving", session: "staff" },
  { name: "issue", path: "/issues", session: "staff" },
  { name: "portal", path: "/portal", session: "customer_brand" },
  // new in 3b
  {
    name: "quick-receive",
    path: "/receiving/quick",
    session: "staff",
    after: true,
  },
  { name: "scan", path: "/scan", session: "staff", after: true },
  { name: "reports", path: "/reports", session: "staff", after: true },
  {
    name: "valuation",
    path: "/reports/valuation",
    session: "staff",
    after: true,
  },
  { name: "sales", path: "/reports/sales", session: "staff", after: true },
  {
    name: "portal-sales",
    path: "/portal?tab=sales",
    session: "customer_brand",
    after: true,
  },
];

async function open(
  browser: Browser,
  mode: Mode,
  session: string,
): Promise<Page> {
  const context = await browser.newContext({
    ...(mode === "mobile"
      ? devices["Pixel 7"]
      : { viewport: { width: 1280, height: 900 } }),
    storageState: state(session),
  });
  return context.newPage();
}

async function main() {
  const which = process.argv[2] === "after" ? "after" : "before";
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  try {
    for (const mode of ["desktop", "mobile"] as const) {
      for (const shot of SHOTS) {
        if (shot.after && which === "before") continue;
        const page = await open(browser, mode, shot.session);
        await page.goto(`${BASE}${shot.path}`, { timeout: 90_000 });
        await page.waitForLoadState("networkidle");
        await page.waitForTimeout(2500);
        await page.screenshot({
          path: path.join(OUT, `${shot.name}-${which}-${mode}.png`),
          fullPage: true,
        });
        await page.context().close();
      }
    }
  } finally {
    await browser.close();
  }
  console.log(`Screenshots (${which}) written to ${OUT}`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
