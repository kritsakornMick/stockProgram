import "./lib/load-env";

import { config } from "dotenv";

import { mkdirSync } from "node:fs";
import path from "node:path";

import {
  chromium,
  devices,
  type Browser,
  type BrowserContext,
  type Page,
} from "@playwright/test";

// The E2E_* credentials live in .env.test.local (they are also read from the environment).
config({ path: ".env.test.local", quiet: true });

// Screenshots of the Pinnacle theme (docs/DESIGN.md v2.1) at desktop 1280 and Pixel 7 width, into
// docs/screenshots/theme-pinnacle/. Not part of the E2E suite and no database access of its own:
// it signs in through the normal login page, so the app must be running on BASE (a production
// build: `npm run build && npm start`). Credentials come from the E2E_* variables and are never
// printed.
//   npx tsx scripts/theme-screenshots.ts
// After the fixed pages it also captures the phase-4 screens that belong to one order (the orders
// hub, an order page, the pick screen, the public tracking page, the portal orders): it finds an
// existing order in the staff orders list, so it needs orders in the dev data and creates none. It
// only opens pages; it scans and saves nothing.

const BASE = process.env.THEME_SHOTS_BASE ?? "http://localhost:3000";
const OUT = path.resolve("docs", "screenshots", "theme-pinnacle");

type Mode = "desktop" | "mobile";
type Role = "STAFF" | "CUSTOMER_BRAND";

const SHOTS: { name: string; path: string; role: Role | null }[] = [
  { name: "login", path: "/login", role: null },
  { name: "dashboard", path: "/dashboard", role: "STAFF" },
  { name: "stock", path: "/stock", role: "STAFF" },
  { name: "products", path: "/products", role: "STAFF" },
  { name: "receiving-quick", path: "/receiving/quick", role: "STAFF" },
  { name: "issue-hub", path: "/issues", role: "STAFF" },
  { name: "reports", path: "/reports", role: "STAFF" },
  { name: "portal", path: "/portal", role: "CUSTOMER_BRAND" },
  { name: "orders-hub", path: "/orders", role: "STAFF" },
  { name: "portal-orders", path: "/portal/orders", role: "CUSTOMER_BRAND" },
];

function credentials(role: Role): { email: string; password: string } {
  const email = process.env[`E2E_${role}_EMAIL`];
  const password = process.env[`E2E_${role}_PASSWORD`];
  if (!email || !password) {
    throw new Error(`E2E_${role}_EMAIL / E2E_${role}_PASSWORD are not set`);
  }
  return { email, password };
}

function contextOptions(mode: Mode) {
  return mode === "mobile"
    ? devices["Pixel 7"]
    : { viewport: { width: 1280, height: 900 } };
}

async function signIn(
  browser: Browser,
  mode: Mode,
  role: Role,
): Promise<BrowserContext> {
  const { email, password } = credentials(role);
  const context = await browser.newContext(contextOptions(mode));
  const page = await context.newPage();
  await page.goto(`${BASE}/login`, { timeout: 90_000 });
  // A click before hydration would submit an empty form.
  await page.waitForLoadState("networkidle");
  await page.getByLabel("อีเมล").fill(email);
  await page.getByLabel("รหัสผ่าน").fill(password);
  await page.getByRole("button", { name: "เข้าสู่ระบบ" }).click();
  await page.waitForURL(role === "STAFF" ? "**/dashboard" : "**/portal", {
    timeout: 90_000,
  });
  await page.close();
  return context;
}

async function capture(page: Page, name: string, mode: Mode, url: string) {
  await page.goto(`${BASE}${url}`, { timeout: 90_000 });
  await page.waitForLoadState("networkidle");
  // Let the live screens finish their first fetch.
  await page.waitForTimeout(2500);
  await page.screenshot({
    path: path.join(OUT, `${name}-${mode}.png`),
    fullPage: true,
  });
}

const ORDER_HREF = /^\/orders\/[0-9a-f-]{36}$/;

// The order pages. Orders come from the staff list; nothing is created or changed.
async function captureOrders(
  browser: Browser,
  mode: Mode,
  staff: BrowserContext,
) {
  const page = await staff.newPage();
  await page.goto(`${BASE}/orders`, { timeout: 90_000 });
  await page.waitForLoadState("networkidle");
  const hrefs = (
    await page.$$eval("a[href^='/orders/']", (links) =>
      links.map((link) => link.getAttribute("href") ?? ""),
    )
  ).filter(
    (href, index, all) => ORDER_HREF.test(href) && all.indexOf(href) === index,
  );
  if (hrefs.length === 0) {
    console.log("No orders in the list: the order pages were skipped");
    await page.close();
    return;
  }
  // The first order for the order page, the first one that can still be picked for the pick screen.
  let pickHref: string | null = null;
  for (const href of hrefs.slice(0, 10)) {
    await page.goto(`${BASE}${href}`, { timeout: 90_000 });
    await page.waitForLoadState("networkidle");
    if ((await page.getByTestId("order-pick").count()) > 0) {
      pickHref = href;
      break;
    }
  }
  const first = hrefs[0] as string;
  await capture(page, "order-page", mode, first);
  const code = await page
    .getByText("รหัสติดตามพัสดุ (ให้ผู้ซื้อ)")
    .locator("xpath=following::span[contains(@class,'font-mono')][1]")
    .innerText();
  if (pickHref) await capture(page, "pick-screen", mode, `${pickHref}/pick`);
  else console.log("No order can be picked: the pick screen was skipped");
  await page.close();

  // The public tracking page: no sign-in.
  const visitor = await browser.newContext(contextOptions(mode));
  const trackPage = await visitor.newPage();
  await capture(
    trackPage,
    "tracking",
    mode,
    `/track/${encodeURIComponent(code.trim())}`,
  );
  await visitor.close();
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  try {
    for (const mode of ["desktop", "mobile"] as const) {
      const sessions = new Map<Role, BrowserContext>();
      for (const shot of SHOTS) {
        if (shot.role === null) {
          const context = await browser.newContext(contextOptions(mode));
          const page = await context.newPage();
          await capture(page, shot.name, mode, shot.path);
          await context.close();
          continue;
        }
        let context = sessions.get(shot.role);
        if (!context) {
          context = await signIn(browser, mode, shot.role);
          sessions.set(shot.role, context);
        }
        const page = await context.newPage();
        await capture(page, shot.name, mode, shot.path);
        await page.close();
      }
      const staff = sessions.get("STAFF");
      if (staff) await captureOrders(browser, mode, staff);
      for (const context of sessions.values()) await context.close();
    }
  } finally {
    await browser.close();
  }
  console.log(`Screenshots written to ${OUT}`);
}

main().catch((error: unknown) => {
  console.error(String(error).slice(0, 400));
  process.exit(1);
});
