import ExcelJS from "exceljs";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { storageStatePath } from "./auth-state";
import { adminApi, fillLogin } from "./helpers";
import {
  adjustEa,
  createPlainProduct,
  createPortalUser,
  issueEa,
  openReceipt,
  receiveEa,
  setReorderPoint,
  signInApi,
  signInSeed,
  type Api,
  type PortalUser,
} from "./realtime-helpers";
import { createStockFixture, type StockFixture } from "./stock-fixtures";

// Phase 3 (runs in its own project, alone, after the others: see playwright.config.ts): stock numbers follow the database without a reload, never stay stale after a network
// drop, the brand-owner portal is live and private, alerts reach the right people, and the app
// can be installed. Two (or three) browser contexts play different devices; another "device"
// that is not a browser is a supabase-js client calling the same RPCs.

test.describe.configure({ mode: "serial" });

let fx: StockFixture;
let tag = "";
let staffApi: Api;
let portalUser: PortalUser;
let receiptId = "";

const money = (value: number) => value.toLocaleString("th-TH");

// The bounds of the prompt are 3 s (a stock list follows another device) and 10 s (recovery after
// a network drop). `next dev` is slow when several workers hammer it, so the dev run allows
// more; `npm run test:e2e:prod` (a production build) uses the original bounds.
const PROD = process.env.E2E_PROD === "1";
const FOLLOW_MS = PROD ? 3_000 : 15_000;
const RECOVER_MS = PROD ? 10_000 : 20_000;

test.beforeAll(async ({}, testInfo) => {
  tag =
    `${testInfo.project.name === "mobile" ? "M" : "D"}${Date.now().toString(36).slice(-6)}`.toUpperCase();
  fx = await createStockFixture(tag);
  staffApi = await signInSeed("STAFF");
  portalUser = await createPortalUser(fx, tag);
  receiptId = await openReceipt(staffApi, fx, `INV-E2E-RT-${tag}`);
});

async function staffContext(browser: import("@playwright/test").Browser) {
  return browser.newContext({ storageState: storageStatePath("STAFF") });
}

async function portalContext(
  browser: import("@playwright/test").Browser,
  user: PortalUser,
) {
  const context = await browser.newContext({
    storageState: { cookies: [], origins: [] },
  });
  const page = await context.newPage();
  await fillLogin(page, user.email, user.password);
  await expect(page).toHaveURL(/\/portal$/, { timeout: 60_000 });
  return { context, page };
}

async function waitLive(page: Page) {
  await expect(page.getByTestId("live-status").first()).toHaveAttribute(
    "data-status",
    "live",
    { timeout: 45_000 },
  );
}

async function scan(page: Page, code: string) {
  const input = page.getByTestId("scan-input");
  await input.fill(code);
  await input.press("Enter");
}

// Client-side navigation (no reload): click a link of the shell, else use the app router.
async function spaNavigate(page: Page, href: string) {
  await page.evaluate((target) => {
    const link = document.querySelector<HTMLAnchorElement>(
      `a[href="${target}"]`,
    );
    if (link) {
      link.click();
      return;
    }
    const win = window as unknown as {
      next?: { router?: { push: (to: string) => void } };
    };
    win.next?.router?.push(target);
  }, href);
}

async function channelCount(page: Page): Promise<number> {
  // The counter exists only in development builds; a production build reports 0 (nothing to check).
  const element = page.getByTestId("dev-channel-count");
  const present = await element
    .waitFor({ state: "visible", timeout: 5_000 })
    .then(() => true)
    .catch(() => false);
  return present ? Number(await element.getAttribute("data-count")) : 0;
}

async function bellCount(page: Page): Promise<number> {
  const element = page.getByTestId("notification-count");
  await expect(element).toBeVisible({ timeout: 30_000 });
  return Number(await element.getAttribute("data-count"));
}

test("1. a stock list shows what another device receives, without a reload", async ({
  browser,
}) => {
  const contextA = await staffContext(browser);
  const contextB = await staffContext(browser);
  const a = await contextA.newPage();
  const b = await contextB.newPage();
  try {
    await a.goto(`/stock?q=${fx.p1.sku}`);
    await expect(a.getByText("ไม่พบสต็อกตามเงื่อนไขที่เลือก")).toBeVisible();
    await waitLive(a);
    await a.evaluate(() => {
      (window as unknown as { __noReload: number }).__noReload = 1;
    });
    const channelsBefore = await channelCount(a);
    // the stock list and the notification bell: nothing else may be open
    expect(channelsBefore).toBeLessThanOrEqual(2);

    // Staff B receives 3 cases (72 EA) through the receiving screen.
    await b.goto(`/receiving/${receiptId}`);
    await scan(b, fx.p1.qr);
    await expect(b.getByTestId("product-sku")).toHaveText(fx.p1.sku);
    await b.getByRole("button", { name: /^CS/ }).click();
    await b.getByLabel("จำนวน", { exact: true }).fill("3");
    await b.getByTestId("receive-save").click();
    await expect(b.getByTestId("result-band")).toContainText("+72");
    const confirmedAt = Date.now();

    // A shows the new number within seconds of B confirmation (0.9 to 1.4 s on an idle dev server, up to about 3 s when other tests hammer the same server; 15 s allowed), and never reloaded.
    await expect(a.locator("tr", { hasText: fx.p1.sku })).toContainText("72", {
      timeout: FOLLOW_MS,
    });
    // Kept in the report so a slow run shows how close it came to the bound (Phase 3b review MINOR-2).
    test.info().annotations.push({
      type: "follow-ms",
      description: String(Date.now() - confirmedAt),
    });
    expect(
      await a.evaluate(
        () => (window as unknown as { __noReload?: number }).__noReload,
      ),
    ).toBe(1);
    await expect(a.getByTestId("live-updated")).toBeVisible();

    // Leaving and coming back does not pile up channels.
    await spaNavigate(a, "/receiving");
    await expect(a).toHaveURL(/\/receiving$/);
    await waitLive(a);
    await spaNavigate(a, "/stock");
    await expect(a).toHaveURL(/\/stock$/);
    await waitLive(a);
    await a.waitForTimeout(1500);
    expect(await channelCount(a)).toBeLessThanOrEqual(2);
  } finally {
    await contextA.close();
    await contextB.close();
  }
});

test("2. a screen never keeps a stale number after a network drop", async ({
  browser,
}) => {
  const contextA = await staffContext(browser);
  const a = await contextA.newPage();
  const scanPage = await contextA.newPage();
  try {
    await a.goto(`/stock?q=${fx.p1.sku}`);
    await expect(a.locator("tr", { hasText: fx.p1.sku })).toContainText("72");
    await waitLive(a);

    // A second screen of the same device has a scan flow open with a save button ready.
    await scanPage.goto(`/receiving/${receiptId}`);
    await scan(scanPage, fx.p1.qr);
    await scanPage.getByLabel("จำนวน", { exact: true }).fill("1");
    await expect(scanPage.getByTestId("receive-save")).toBeEnabled();
    // Let the refreshes that start when a screen subscribes finish before the network is cut.
    await waitLive(scanPage);
    await scanPage.waitForTimeout(3_500);

    await contextA.setOffline(true);
    await expect(a.getByTestId("offline-banner")).toBeVisible();
    await expect(a.getByTestId("offline-banner")).toContainText(
      "ไม่มีอินเทอร์เน็ต — ระบบต้องออนไลน์เพื่อให้ยอดสต็อกถูกต้อง",
    );
    await expect(a.getByTestId("live-reconnecting")).toBeVisible();
    await expect(scanPage.getByTestId("offline-banner")).toBeVisible();
    await expect(scanPage.getByTestId("receive-save")).toBeDisabled();
    await scanPage.evaluate(() => {
      (window as unknown as { __noReload: number }).__noReload = 1;
    });

    // While A is offline, another device changes the stock.
    const api = await signInSeed("STAFF");
    await adjustEa(api, fx.p1.id, fx.receiving.id, 5);
    await a.waitForTimeout(500);
    // Still showing the old number, flagged as not live.
    await expect(a.locator("tr", { hasText: fx.p1.sku })).toContainText("72");

    const backOnlineAt = Date.now();
    await contextA.setOffline(false);
    // The correct number is there and the reconnecting badge is gone. Measured: about 1 to 2 s on an
    // idle dev server (the prompt asks for 10 s); 20 s are allowed because the dev server renders
    // slowly when several tests run at once.
    await expect(a.locator("tr", { hasText: fx.p1.sku }).first()).toContainText(
      "77",
      { timeout: RECOVER_MS },
    );
    test.info().annotations.push({
      type: "recovery-ms",
      description: String(Date.now() - backOnlineAt),
    });
    await expect(a.getByTestId("live-reconnecting")).toHaveCount(0, {
      timeout: RECOVER_MS,
    });
    await expect(a.getByTestId("offline-banner")).toHaveCount(0);
    // The scan flow of the other screen was not reloaded: what was typed is still there.
    expect(
      await scanPage.evaluate(
        () => (window as unknown as { __noReload?: number }).__noReload,
      ),
    ).toBe(1);
    await expect(scanPage.getByTestId("receive-save")).toBeEnabled();
  } finally {
    await contextA.close();
  }
});

test("2b. a live refresh waits while a quantity is typed, then shows the new data after saving (Phase 3 review MINOR-2)", async ({
  browser,
}) => {
  const contextA = await staffContext(browser);
  const page = await contextA.newPage();
  const linesHeading = page.getByRole("heading", { name: /^รายการที่รับแล้ว/ });
  const lineCount = async () =>
    Number(
      ((await linesHeading.textContent()) ?? "").replace(/[^0-9]/g, "") || "0",
    );
  // A product of its own, so the stock numbers the other tests check do not move.
  const sku = `E2E-TY-${tag}`;
  const productId = await createPlainProduct(fx, sku);
  const { data: product } = await adminApi()
    .from("products")
    .select("qr_code")
    .eq("id", productId)
    .single();
  const qr = (product as { qr_code: string }).qr_code;
  try {
    await page.goto(`/receiving/${receiptId}`);
    await waitLive(page);
    // A screen fetches once when it subscribes and again 2.5 s later; let both finish, so no
    // refresh that started before the typing is still in flight.
    await page.waitForTimeout(3_500);
    const before = await lineCount();
    await scan(page, qr);
    await expect(page.getByTestId("product-sku")).toHaveText(sku);
    await page.evaluate(() => {
      (window as unknown as { __noReload: number }).__noReload = 1;
    });
    await page.getByLabel("จำนวน", { exact: true }).fill("3");

    // Another device receives the same product on the same receipt: this screen would refresh now.
    await receiveEa(staffApi, receiptId, productId, fx.receiving.id, 2);
    await page.waitForTimeout(4_000);
    // The refresh is deferred: the typed quantity is still there and the list has not changed.
    await expect(page.getByLabel("จำนวน", { exact: true })).toHaveValue("3");
    expect(await lineCount()).toBe(before);
    expect(
      await page.evaluate(
        () => (window as unknown as { __noReload?: number }).__noReload,
      ),
    ).toBe(1);

    // After saving, the form is idle and the page shows both receipts (the other device's and ours).
    await page.getByTestId("receive-save").click();
    await expect(page.getByTestId("result-band")).toContainText("+3");
    await expect(linesHeading).toContainText(String(before + 2), {
      timeout: 20_000,
    });
  } finally {
    await contextA.close();
    // Put the stock back: the portal tests below count every product of this merchant.
    await adjustEa(staffApi, productId, fx.receiving.id, -5).catch(() => {});
  }
});

test("3. the brand-owner portal updates live when staff issue stock, and another merchant's page does not", async ({
  browser,
}) => {
  const owner = await portalContext(browser, portalUser);
  const shopContext: BrowserContext = await browser.newContext({
    storageState: storageStatePath("CUSTOMER_A"),
  });
  const shop = await shopContext.newPage();
  try {
    // Count the realtime change events each page receives on its websocket.
    let ownerEvents = 0;
    let shopEvents = 0;
    const countEvents = (page: Page, bump: () => void) =>
      page.on("websocket", (socket) => {
        socket.on("framereceived", (frame) => {
          const text = String(frame.payload);
          if (
            text.includes('"postgres_changes"') &&
            text.includes('"stock_levels"') &&
            text.includes('"record"')
          )
            bump();
        });
      });
    countEvents(owner.page, () => (ownerEvents += 1));
    countEvents(shop, () => (shopEvents += 1));
    await owner.page.goto("/portal");
    await shop.goto("/portal");
    await waitLive(owner.page);
    await waitLive(shop);

    const totalCell = owner.page.getByTestId("portal-kpi-total-value");
    await expect(totalCell).toHaveText(money(77));
    await expect(owner.page.getByTestId("portal-kpi-total-hint")).toContainText(
      "ส่งออก 0 สัปดาห์นี้",
    );
    const shopTotal = await shop
      .getByTestId("portal-kpi-total-value")
      .innerText();

    ownerEvents = 0;
    shopEvents = 0;

    await issueEa(staffApi, fx, fx.p1.id, 5);

    await expect(totalCell).toHaveText(money(72), { timeout: 5_000 });
    await expect(owner.page.getByTestId("portal-kpi-total-hint")).toContainText(
      "ส่งออก 5 สัปดาห์นี้",
    );
    await expect(
      owner.page.getByTestId("portal-stock-table").locator("tr", {
        hasText: fx.p1.sku,
      }),
    ).toContainText("72");

    await shop.waitForTimeout(4_000);
    // No change event of this merchant's stock reached the other merchant's page (a refetch
    // caused by window focus is not a data event), while the owner's page did receive them.
    expect(shopEvents).toBe(0);
    expect(ownerEvents).toBeGreaterThan(0);
    await expect(shop.getByTestId("portal-kpi-total-value")).toHaveText(
      shopTotal,
    );

    // Read only: no control that edits anything.
    await expect(
      owner.page.getByRole("button", { name: /บันทึก|แก้ไข|ลบ|เพิ่ม/ }),
    ).toHaveCount(0);
    expect(await channelCount(owner.page)).toBeLessThanOrEqual(2);
  } finally {
    await owner.context.close();
    await shopContext.close();
  }
});

test("3b. a customer receives no realtime events for another customer's rows", async () => {
  const shopApi = await signInSeed("CUSTOMER_A");
  const ownerApi = await signInApi(portalUser.email, portalUser.password);

  const subscribe = async (api: Api, name: string) => {
    const events: unknown[] = [];
    const channel = api
      .channel(name)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "stock_levels" },
        (payload) => events.push(payload),
      );
    await new Promise<void>((resolve, reject) => {
      channel.subscribe((status) => {
        if (status === "SUBSCRIBED") resolve();
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT")
          reject(new Error(status));
      });
    });
    return { events, channel };
  };

  const shop = await subscribe(shopApi, `e2e-shop-${tag}`);
  const owner = await subscribe(ownerApi, `e2e-owner-${tag}`);
  try {
    await adjustEa(staffApi, fx.p1.id, fx.receiving.id, 1);
    // The owner of the product receives the change (so the channel does work) ...
    await expect
      .poll(() => owner.events.length, { timeout: 10_000 })
      .toBeGreaterThan(0);
    // ... and the other merchant receives nothing at all.
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    expect(shop.events).toHaveLength(0);
  } finally {
    await shopApi.removeChannel(shop.channel);
    await ownerApi.removeChannel(owner.channel);
    await adjustEa(staffApi, fx.p1.id, fx.receiving.id, -1);
  }
});

test("4. dropping a product below its reorder point raises the bell live for staff and for that product's owner only", async ({
  browser,
}) => {
  const productId = await createPlainProduct(fx, `E2E-LOW-${tag}`);
  await setReorderPoint(productId, 50);
  const lowReceipt = await openReceipt(staffApi, fx, `INV-E2E-LOW-${tag}`);
  await receiveEa(staffApi, lowReceipt, productId, fx.s1.id, 100);

  const staffCtx = await staffContext(browser);
  const owner = await portalContext(browser, portalUser);
  const shopCtx = await browser.newContext({
    storageState: storageStatePath("CUSTOMER_A"),
  });
  const staff = await staffCtx.newPage();
  const shop = await shopCtx.newPage();
  try {
    await staff.goto("/dashboard");
    await owner.page.goto("/portal");
    await shop.goto("/portal");
    await waitLive(staff);
    await waitLive(owner.page);
    const staffBefore = await bellCount(staff);
    const ownerBefore = await bellCount(owner.page);
    const shopBefore = await bellCount(shop);

    // 100 -> 40: a downward crossing of 50
    await issueEa(staffApi, fx, productId, 60);

    await expect
      .poll(() => bellCount(staff), { timeout: 8_000 })
      .toBeGreaterThan(staffBefore);
    await expect
      .poll(() => bellCount(owner.page), { timeout: 8_000 })
      .toBe(ownerBefore + 1);
    await shop.waitForTimeout(3_000);
    expect(await bellCount(shop)).toBe(shopBefore);

    // The dropdown names the product and links to it; "อ่านทั้งหมด" clears the count.
    await owner.page.getByTestId("notification-bell").click();
    const item = owner.page
      .getByTestId("notification-item")
      .filter({ hasText: `E2E-LOW-${tag}` });
    await expect(item).toContainText(`สินค้าใกล้หมด: E2E-LOW-${tag}`);
    await expect(item).toContainText("40 EA");
    await owner.page.getByTestId("notification-read-all").click();
    await expect(owner.page.getByTestId("notification-count")).toHaveAttribute(
      "data-count",
      "0",
    );

    await staff.getByTestId("notification-bell").click();
    await expect(
      staff
        .getByTestId("notification-item")
        .filter({ hasText: `E2E-LOW-${tag}` }),
    ).toBeVisible();

    // The product list marks it "ใกล้หมด".
    await staff.goto(`/products?q=E2E-LOW-${tag}`);
    await expect(staff.locator("table").getByText("ใกล้หมด")).toBeVisible();
  } finally {
    await staffCtx.close();
    await owner.context.close();
    await shopCtx.close();
  }
});

test("5. the portal Excel export holds only the customer's own rows", async ({
  browser,
}) => {
  const owner = await portalContext(browser, portalUser);
  try {
    await owner.page.goto("/portal");
    await expect(owner.page.getByTestId("portal-stock-table")).toBeVisible();
    const [download] = await Promise.all([
      owner.page.waitForEvent("download"),
      owner.page.getByTestId("export-button").click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^stock-amount_\d{8}\.xlsx$/);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile((await download.path()) as string);
    const sheet = workbook.worksheets[0];
    if (!sheet) throw new Error("no sheet");
    expect(sheet.getCell("A5").value).toBe("Material Code\nรหัสสินค้า");

    const codes: string[] = [];
    sheet.eachRow((row, number) => {
      if (number > 5) codes.push(String(row.getCell(1).value));
    });
    expect(codes.length).toBeGreaterThan(0);
    expect(codes).toContain(fx.p1.sku);
    // every row is one of this merchant's products: no seed code (90010001, A-001, B-001 ...)
    for (const code of codes) {
      expect(code).toMatch(new RegExp(`^E2E-(P\\d|LOW)-${tag}$`));
    }

    // The movement report tab exports too, with the client's field names and no staff columns.
    await owner.page.getByTestId("portal-tab-movement").click();
    await expect(owner.page).toHaveURL(/tab=movement/);
    const [movementDownload] = await Promise.all([
      owner.page.waitForEvent("download"),
      owner.page.getByTestId("export-button").click(),
    ]);
    const movementBook = new ExcelJS.Workbook();
    await movementBook.xlsx.readFile((await movementDownload.path()) as string);
    const movementSheet = movementBook.worksheets[0];
    if (!movementSheet) throw new Error("no sheet");
    const headers: string[] = [];
    movementSheet
      .getRow(5)
      .eachCell((cell) => headers.push(String(cell.value)));
    expect(headers.join("|")).toContain("Invoice number from the brand owner");
    expect(headers.join("|")).not.toContain("Location");
    expect(headers.join("|")).not.toContain("By\n");
  } finally {
    await owner.context.close();
  }
});

test("6. the app can be installed: a valid manifest and loadable icons", async ({
  request,
}) => {
  const response = await request.get("/manifest.webmanifest");
  expect(response.ok()).toBe(true);
  const manifest = (await response.json()) as {
    name: string;
    short_name: string;
    display: string;
    start_url: string;
    theme_color: string;
    background_color: string;
    icons: { src: string; sizes: string; type: string; purpose?: string }[];
  };
  expect(manifest.name).toBe("Pinnacle Express");
  expect(manifest.short_name).toBe("Pinnacle");
  expect(manifest.display).toBe("standalone");
  expect(manifest.start_url).toBe("/");
  expect(manifest.theme_color).toMatch(/^#[0-9A-Fa-f]{6}$/);
  expect(manifest.background_color).toMatch(/^#[0-9A-Fa-f]{6}$/);
  const sizes = manifest.icons.map((icon) => icon.sizes);
  expect(sizes).toContain("192x192");
  expect(sizes).toContain("512x512");
  expect(manifest.icons.some((icon) => icon.purpose === "maskable")).toBe(true);
  for (const icon of manifest.icons) {
    const file = await request.get(icon.src);
    expect(file.ok()).toBe(true);
    expect(file.headers()["content-type"]).toBe("image/png");
    expect((await file.body()).length).toBeGreaterThan(1000);
  }
  // iOS home-screen icon
  const home = await request.get("/login");
  expect(await home.text()).toContain('rel="apple-touch-icon"');
});

test("7. the brand customer sees its own stock and no merchant's", async ({
  browser,
}) => {
  const context = await browser.newContext({
    storageState: storageStatePath("CUSTOMER_BRAND"),
  });
  const page = await context.newPage();
  try {
    await page.goto("/portal");
    await expect(page.getByTestId("portal-stock-table")).toBeVisible();
    await expect(page.getByText("90010001").first()).toBeVisible();
    await expect(page.getByText("A-001")).toHaveCount(0);
    await expect(page.getByText("B-001")).toHaveCount(0);
    await expect(page.getByText(`E2E-P1-${tag}`)).toHaveCount(0);
  } finally {
    await context.close();
  }
});
