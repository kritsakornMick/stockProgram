import "./lib/load-env";

import { mkdirSync } from "node:fs";
import path from "node:path";

import { chromium, devices, type Browser, type Page } from "@playwright/test";
import sharp from "sharp";

import { assertDevEnvironment } from "./lib/guard";

// Takes the Phase 3 screenshots (docs/screenshots/phase-3) at desktop and Pixel 7 width: the staff
// dashboard, the brand-owner portal, the notification bell, the offline banner and the look of the
// installed app. The dev server must be running on http://localhost:3000 with seeded data
// (`npm run demo:prepare`). Sessions come from tests/e2e/.auth (created by the E2E global setup).
// Usage: npx tsx scripts/phase3-screenshots.ts

assertDevEnvironment();

const OUT = path.resolve("docs", "screenshots", "phase-3");
const BASE = "http://localhost:3000";
const state = (name: string) =>
  path.resolve("tests", "e2e", ".auth", `${name}.json`);

type Mode = "desktop" | "mobile";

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

async function settle(page: Page) {
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(2500);
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  try {
    for (const mode of ["desktop", "mobile"] as const) {
      // staff dashboard
      const staff = await open(browser, mode, "staff");
      await staff.goto(`${BASE}/dashboard`, { timeout: 90_000 });
      await settle(staff);
      await staff.screenshot({
        path: path.join(OUT, `dashboard-${mode}.png`),
        fullPage: true,
      });

      // notifications: the bell open
      await staff.getByTestId("notification-bell").click();
      await staff.waitForTimeout(600);
      await staff.screenshot({
        path: path.join(OUT, `notifications-${mode}.png`),
      });
      await staff.close();

      // brand-owner portal
      const brand = await open(browser, mode, "customer_brand");
      await brand.goto(`${BASE}/portal`, { timeout: 90_000 });
      await settle(brand);
      await brand.screenshot({
        path: path.join(OUT, `portal-${mode}.png`),
        fullPage: true,
      });
      await brand.getByTestId("notification-bell").click();
      await brand.waitForTimeout(600);
      await brand.screenshot({
        path: path.join(OUT, `portal-notifications-${mode}.png`),
      });
      await brand.close();

      // offline banner
      const offline = await open(browser, mode, "staff");
      await offline.goto(`${BASE}/stock`, { timeout: 90_000 });
      await settle(offline);
      await offline.context().setOffline(true);
      await offline.getByTestId("offline-banner").waitFor();
      await offline.waitForTimeout(600);
      await offline.screenshot({
        path: path.join(OUT, `offline-banner-${mode}.png`),
      });
      await offline.context().close();
    }

    // The installed look: the app in standalone mode (no browser bar, as when it is opened from the
    // home screen) next to its home-screen icon.
    const context = await browser.newContext({
      ...devices["Pixel 7"],
      storageState: state("staff"),
    });
    const page = await context.newPage();
    await page.emulateMedia({ media: "screen" });
    await page.goto(`${BASE}/dashboard`, { timeout: 90_000 });
    await settle(page);
    const app = await page.screenshot();
    await context.close();

    const icon = await sharp(path.resolve("public", "icons", "icon-192.png"))
      .resize(144, 144)
      .png()
      .toBuffer();
    const appWidth = (await sharp(app).metadata()).width ?? 412;
    const appHeight = (await sharp(app).metadata()).height ?? 915;
    const canvasWidth = appWidth + 260;
    const label = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="260" height="60"><text x="130" y="38" font-family="sans-serif" font-size="26" font-weight="700" text-anchor="middle" fill="#2C2C2A">Pinnacle</text></svg>`,
    );
    await sharp({
      create: {
        width: canvasWidth,
        height: appHeight,
        channels: 4,
        background: "#F1EFE8",
      },
    })
      .composite([
        { input: app, left: 0, top: 0 },
        { input: icon, left: appWidth + 58, top: 60 },
        { input: label, left: appWidth, top: 214 },
      ])
      .png()
      .toFile(path.join(OUT, "pwa-installed.png"));
  } finally {
    await browser.close();
  }
  console.log(`Screenshots written to ${OUT}`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
