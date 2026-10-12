import "./lib/load-env";

import { mkdirSync } from "node:fs";
import path from "node:path";

import { chromium, devices, type Browser, type Page } from "@playwright/test";

import { connectDb } from "./lib/db";
import { assertDevEnvironment } from "./lib/guard";
import { staffClient } from "./lib/seed-demo";
import { createFreshDemoOrder, pickOrder } from "./lib/seed-orders";

// Takes the Phase 4 screenshots (docs/screenshots/phase-4) at desktop and Pixel 7 width:
// the orders hub, the order page, the pick screen (with a wrong-product scan), the packing
// station, the shipping scan, returns, public tracking (valid, invalid, rate limited) and the
// portal orders. The dev server must be running on http://localhost:3000 with seeded data
// (`npm run seed:dev`); sessions come from tests/e2e/.auth (created by the E2E global setup).

assertDevEnvironment();

const OUT = path.resolve("docs", "screenshots", "phase-4");
const BASE = "http://localhost:3000";
const state = (name: string) =>
  path.resolve("tests", "e2e", ".auth", `${name}.json`);

type Mode = "desktop" | "mobile";

async function open(
  browser: Browser,
  mode: Mode,
  session: string | null,
  headers: Record<string, string> = {},
): Promise<Page> {
  const context = await browser.newContext({
    ...(mode === "mobile"
      ? devices["Pixel 7"]
      : { viewport: { width: 1280, height: 900 } }),
    ...(session ? { storageState: state(session) } : {}),
    extraHTTPHeaders: headers,
  });
  return context.newPage();
}

async function shot(page: Page, name: string, mode: Mode, full = true) {
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(1500);
  await page.screenshot({
    path: path.join(
      OUT,
      `${name}-${mode === "mobile" ? "pixel7" : "desktop"}.png`,
    ),
    fullPage: full,
  });
}

async function scan(page: Page, code: string) {
  const input = page.getByTestId("scan-input");
  await input.fill(code);
  await input.press("Enter");
  await page.waitForTimeout(900);
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const db = await connectDb();
  const brand = (
    await db.query<{ id: string }>(
      "select id from public.customers where code = 'BRAND-DEMO'",
    )
  ).rows[0];
  if (!brand) throw new Error("run npm run seed:dev first");
  const orderBy = async (orderNo: string) =>
    (
      await db.query<{ id: string; qr_code: string; tracking_code: string }>(
        "select id, qr_code, tracking_code from public.orders where customer_id = $1 and order_no = $2",
        [brand.id, orderNo],
      )
    ).rows[0];
  const shipped = await orderBy("BD-ORD-0004");
  const returned = await orderBy("BD-ORD-0005");
  const packed = await orderBy("BD-ORD-0003");
  if (!shipped || !returned || !packed) throw new Error("demo orders missing");

  const locationQr = (
    await db.query<{ qr_code: string }>(
      `select l.qr_code from public.locations l join public.warehouses w on w.id = l.warehouse_id
        where w.code = 'WH1' and l.code = 'A-01-01'`,
    )
  ).rows[0]?.qr_code;

  // A fresh order to pick (with the wrong-product scan), and one picked and ready to pack.
  const stamp = Date.now().toString(36).toUpperCase();
  const toPick = await createFreshDemoOrder(db, `SHOT-${stamp}-A`);
  const toPack = await createFreshDemoOrder(db, `SHOT-${stamp}-B`);
  const client = await staffClient();
  const ctx = {
    client,
    db,
    warehouseId: (
      await db.query<{ id: string }>(
        "select id from public.warehouses where code = 'WH1'",
      )
    ).rows[0]?.id as string,
    products: {},
  };
  await pickOrder(ctx, toPack.id);

  const browser = await chromium.launch();
  try {
    for (const mode of ["desktop", "mobile"] as const) {
      // ---- staff screens ---------------------------------------------------------------------
      let page = await open(browser, mode, "staff");
      await page.goto(`${BASE}/orders`, { timeout: 90_000 });
      await shot(page, "orders-hub", mode);
      await page.goto(`${BASE}/orders/${returned.id}`);
      await shot(page, "order-detail", mode);

      await page.goto(`${BASE}/orders/${toPick.id}/pick`);
      await page.waitForLoadState("networkidle");
      await scan(page, "90030001");
      await shot(page, "pick-wrong-product", mode, false);
      if (locationQr) await scan(page, locationQr);
      await scan(page, "90010001");
      await shot(page, "pick-screen", mode);

      await page.goto(`${BASE}/pack?code=${encodeURIComponent(toPack.qrCode)}`);
      await shot(page, "pack-station", mode);
      await page.goto(
        `${BASE}/ship?code=${encodeURIComponent(packed.qr_code)}`,
      );
      await shot(page, "ship-scan", mode);

      await page.goto(`${BASE}/returns`);
      await shot(page, "returns-list", mode);
      await page.goto(`${BASE}/returns/new?order=${shipped.id}`);
      await shot(page, "returns-new", mode);
      await page.goto(`${BASE}/dashboard`);
      await shot(page, "dashboard-orders", mode);
      await page.goto(`${BASE}/reports/sla`);
      await shot(page, "report-sla", mode);
      await page.context().close();

      // ---- public tracking -------------------------------------------------------------------
      const ip = `203.0.113.${100 + Math.floor(Math.random() * 100)}`;
      page = await open(browser, mode, null, { "x-forwarded-for": ip });
      await page.goto(`${BASE}/track/${shipped.tracking_code}`);
      await shot(page, "track-valid", mode);
      await page.goto(`${BASE}/track/ABCDEFGHJKMN`);
      await shot(page, "track-invalid", mode);
      for (let i = 0; i < 10; i += 1) {
        await page.goto(`${BASE}/track/ABCDEFGHJKMN`);
      }
      await page.goto(`${BASE}/track/ABCDEFGHJKMN`);
      await shot(page, "track-rate-limited", mode);
      await page.context().close();

      // ---- the merchant's portal -------------------------------------------------------------
      page = await open(browser, mode, "customer_brand");
      await page.goto(`${BASE}/portal/orders`);
      await shot(page, "portal-orders", mode);
      await page.goto(`${BASE}/portal/orders/${shipped.id}`);
      await shot(page, "portal-order-detail", mode);
      await page.goto(`${BASE}/portal/returns`);
      await shot(page, "portal-returns", mode);
      await page.context().close();
    }
  } finally {
    await browser.close();
    await db.end();
  }
  console.log(`Screenshots written to ${OUT}`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
