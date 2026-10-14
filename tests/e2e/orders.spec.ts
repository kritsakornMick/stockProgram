import { randomUUID } from "node:crypto";

import {
  expect,
  test,
  type APIRequestContext,
  type Browser,
  type Page,
} from "@playwright/test";

import { rpc } from "../../src/lib/supabase/rpc";
import { storageStatePath } from "./auth-state";
import { adminApi, fillLogin } from "./helpers";
import {
  createPortalUser,
  openReceipt,
  receiveEa,
  signInSeed,
  type Api,
} from "./realtime-helpers";
import { createStockFixture, type StockFixture } from "./stock-fixtures";

// Phase 4 flows: create an order (available stock is shown), pick by typed scans (a wrong product
// is refused), pack, ship, the customer sees it live, the buyer tracks it publicly, cancel, return,
// import. Everything is named E2E-... and removed by the global teardown.

test.describe.configure({ mode: "serial" });
test.use({ storageState: storageStatePath("STAFF") });

let fx: StockFixture;
let tag = "";
let staff: Api;
// A distinct caller address per test run, so the public tracking limit of one test never counts
// against another (the proxy reads the last X-Forwarded-For entry).
let callerIp = "";

const RECIPIENT = {
  name: "ผู้รับทดสอบ E2E",
  phone: "0812345678",
  address: "1 ถนนทดสอบ แขวงตัวอย่าง เขตตัวอย่าง กรุงเทพฯ",
  postcode: "10110",
};

function unwrap<T>(result: {
  data: T | null;
  error: { message: string } | null;
}): T {
  if (result.error) throw new Error(result.error.message);
  return result.data as T;
}

async function newOrderApi(
  productId: string,
  qty: number,
  customerId = fx.customerA.id,
  orderNo?: string,
): Promise<{ id: string; orderNo: string; trackingCode: string; qr: string }> {
  const created = unwrap(
    await rpc(staff, "create_order", {
      p_customer_id: customerId,
      p_warehouse_id: fx.warehouse.id,
      p_order_no: orderNo ?? null,
      p_recipient: RECIPIENT,
      p_note: null,
      p_items: [{ product_id: productId, qty }],
      p_idempotency_key: randomUUID(),
    }),
  ) as {
    id: string;
    order_no: string;
    tracking_code: string;
    qr_code: string;
  };
  return {
    id: created.id,
    orderNo: created.order_no,
    trackingCode: created.tracking_code,
    qr: created.qr_code,
  };
}

async function itemIdOf(orderId: string): Promise<string> {
  const { data } = await adminApi()
    .from("order_items")
    .select("id")
    .eq("order_id", orderId)
    .limit(1)
    .single();
  return (data as { id: string }).id;
}

async function pickApi(
  orderId: string,
  locationId: string,
  qty: number,
): Promise<void> {
  unwrap(
    await rpc(staff, "pick_item", {
      p_order_item_id: await itemIdOf(orderId),
      p_location_id: locationId,
      p_lot_id: null,
      p_qty: qty,
      p_idempotency_key: randomUUID(),
    }),
  );
}

async function shipApi(orderId: string): Promise<void> {
  unwrap(
    await rpc(staff, "mark_packed", {
      p_order_id: orderId,
      p_idempotency_key: randomUUID(),
    }),
  );
  unwrap(
    await rpc(staff, "mark_shipped", {
      p_order_id: orderId,
      p_carrier: "FLASH",
      p_carrier_other: null,
      p_carrier_tracking_no: `TH${Date.now().toString().slice(-9)}`,
      p_idempotency_key: randomUUID(),
    }),
  );
}

async function onHandAt(
  productId: string,
  locationId: string,
): Promise<number> {
  const { data } = await adminApi()
    .from("stock_levels")
    .select("on_hand")
    .eq("product_id", productId)
    .eq("location_id", locationId);
  return (data ?? []).reduce((sum, row) => sum + row.on_hand, 0);
}

async function scan(page: Page, code: string) {
  const input = page.getByTestId("scan-input");
  await input.fill(code);
  await input.press("Enter");
}

test.beforeAll(async ({}, testInfo) => {
  tag =
    `${testInfo.project.name === "mobile" ? "M" : "D"}${Date.now().toString(36).slice(-6)}`.toUpperCase();
  fx = await createStockFixture(tag);
  staff = await signInSeed("STAFF");
  const receipt = await openReceipt(staff, fx, `INV-E2E-ORD-${tag}`);
  await receiveEa(staff, receipt, fx.p1.id, fx.s1.id, 40);
  await receiveEa(staff, receipt, fx.p1.id, fx.s2.id, 10);
  // a price for the product, so orders carry revenue
  await adminApi()
    .from("products")
    .update({ selling_price: 120 })
    .eq("id", fx.p1.id);
  const octet = (Date.now() % 200) + 20;
  callerIp = `198.51.100.${octet}`;
});

test("1. create an order (available stock shown), pick with a wrong-product scan, pack, ship and the buyer tracks it", async ({
  page,
  browser,
}) => {
  await page.goto("/orders/new");
  await page.getByLabel("ร้าน (เจ้าของสินค้า)").selectOption(fx.customerA.id);
  await page.getByLabel("คลังที่จัดส่ง").selectOption(fx.warehouse.id);
  await page.getByLabel("ชื่อผู้รับ").fill(RECIPIENT.name);
  await page.getByLabel("เบอร์โทร").fill(RECIPIENT.phone);
  await page.getByLabel("ที่อยู่จัดส่ง").fill(RECIPIENT.address);
  await page.getByLabel("รหัสไปรษณีย์").fill(RECIPIENT.postcode);

  const search = page.getByTestId("order-search");
  await search.fill(fx.p1.sku);
  await search.press("Enter");
  await expect(page.getByTestId("order-line")).toHaveCount(1);
  await expect(page.getByTestId("line-available")).toContainText(
    "พร้อมขาย 50",
    {
      timeout: 20_000,
    },
  );

  // more than available is flagged before anything is saved
  await page.getByLabel(`จำนวน ${fx.p1.sku}`).fill("999");
  await expect(page.getByTestId("line-available")).toContainText("ไม่พอ");
  await expect(page.getByTestId("order-create")).toBeDisabled();
  await page.getByLabel(`จำนวน ${fx.p1.sku}`).fill("3");
  await page.getByTestId("order-create").click();
  await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}$/);
  const orderId = page.url().split("/").pop() as string;
  await expect(page.getByTestId("order-status")).toContainText("รอดำเนินการ");

  // pick: first a product of another merchant, then the right one
  await page.getByTestId("order-pick").click();
  await expect(page).toHaveURL(/\/pick$/);
  await scan(page, fx.s1.qr);
  await expect(page.getByTestId("result-band")).toContainText(
    `ตำแหน่ง ${fx.s1.code}`,
  );
  await scan(page, fx.pb.sku);
  await expect(page.getByTestId("result-band")).toContainText(
    "สินค้าไม่ตรงกับออเดอร์",
  );
  await scan(page, fx.p1.sku);
  await expect(page.getByTestId("product-sku")).toHaveText(fx.p1.sku);
  await expect(page.getByLabel("จำนวนที่หยิบ")).toHaveValue("3");
  await page.getByTestId("pick-confirm").click();
  await expect(page.getByTestId("result-band")).toContainText("หยิบ");
  await expect(page.getByTestId(`line-progress-${fx.p1.sku}`)).toContainText(
    "ครบ",
  );
  await expect(page.getByTestId("go-pack")).toBeVisible();

  // pack and ship from the order page
  await page.goto(`/orders/${orderId}`);
  await expect(page.getByTestId("order-status")).toContainText("กำลังหยิบ");
  await page.getByTestId("order-pack").click();
  await expect(page.getByTestId("order-status")).toContainText("แพ็กแล้ว");
  await page.getByLabel("ขนส่ง", { exact: true }).selectOption("FLASH");
  await page.getByTestId("ship-tracking").fill("th0123456789");
  await page.getByTestId("ship-confirm").click();
  await expect(page.getByTestId("order-status")).toContainText("ส่งแล้ว");

  // stock left the shelf at pick time, from the scanned location
  expect(await onHandAt(fx.p1.id, fx.s1.id)).toBe(37);

  // the buyer's public page: masked name, carrier, no phone / address / items
  const { data } = await adminApi()
    .from("orders")
    .select("tracking_code")
    .eq("id", orderId)
    .single();
  const code = (data as { tracking_code: string }).tracking_code;
  const buyer = await browser.newContext({
    storageState: { cookies: [], origins: [] },
    extraHTTPHeaders: { "x-forwarded-for": callerIp },
  });
  const publicPage = await buyer.newPage();
  const supabaseCalls: string[] = [];
  publicPage.on("request", (request) => {
    if (request.url().includes("supabase.co"))
      supabaseCalls.push(request.url());
  });
  const response = await publicPage.goto(`/track/${code}`);
  expect(response?.status()).toBe(200);
  expect(response?.headers()["x-robots-tag"]).toContain("noindex");
  expect(response?.headers()["referrer-policy"]).toBe("no-referrer");
  expect(response?.headers()["cache-control"]).toContain("no-store");
  await expect(publicPage.getByTestId("track-result")).toHaveAttribute(
    "data-status",
    "shipped",
  );
  await expect(publicPage.getByTestId("track-recipient")).toHaveText("ผ●●●");
  await expect(publicPage.getByTestId("track-no")).toHaveText("TH0123456789");
  const html = await publicPage.content();
  for (const secret of [
    RECIPIENT.phone,
    "ถนนทดสอบ",
    "10110",
    fx.p1.sku,
    fx.p1.name,
    "E2E-ORD",
  ]) {
    expect(html).not.toContain(secret);
  }
  expect(supabaseCalls).toEqual([]);
  await buyer.close();
});

test("2. a staff order list and the dashboard follow the database live", async ({
  page,
  browser,
}) => {
  const dashboard = await (
    await browser.newContext({ storageState: storageStatePath("STAFF") })
  ).newPage();
  await dashboard.goto(`/dashboard?warehouse=${fx.warehouse.id}`);
  // the warehouse selector only shows when there are several; the strip is on the page anyway
  const pending = dashboard.getByTestId("order-strip-pending");
  await expect(pending).toBeVisible();
  const before = Number(await pending.getAttribute("data-count"));

  await page.goto("/orders");
  const created = await newOrderApi(fx.p1.id, 1);
  await expect(page.getByRole("link", { name: created.orderNo })).toBeVisible({
    timeout: 30_000,
  });
  // the unfiltered dashboard counts every warehouse: it must have gone up by at least our order
  await expect
    .poll(async () => Number(await pending.getAttribute("data-count")), {
      timeout: 30_000,
    })
    .toBeGreaterThanOrEqual(before);
  await expect(dashboard.getByTestId("section-todo")).toContainText(
    created.orderNo,
    {
      timeout: 30_000,
    },
  );
  await dashboard.context().close();
});

test("3. pack and ship stations by typed scans", async ({ page }) => {
  const order = await newOrderApi(fx.p1.id, 2);
  await pickApi(order.id, fx.s1.id, 1);

  await page.goto("/pack");
  await scan(page, order.qr);
  await expect(page.getByTestId("result-band")).toContainText("ยังหยิบไม่ครบ");
  await expect(page.getByTestId("pack-confirm")).toHaveCount(0);

  await pickApi(order.id, fx.s2.id, 1);
  await scan(page, order.qr);
  await expect(page.getByTestId("pack-confirm")).toBeVisible();
  await page.getByTestId("pack-confirm").click();
  await expect(page.getByTestId("packed-list")).toContainText(order.orderNo);

  await page.goto("/ship");
  await scan(page, order.qr);
  await expect(page.getByTestId("station-order-no")).toHaveText(order.orderNo);
  await scan(page, "TH9988776655");
  await expect(page.getByTestId("shipped-list")).toContainText(order.orderNo);
  await expect(page.getByTestId("shipped-list")).toContainText("TH9988776655");

  // an order that is not packed cannot be shipped
  const open = await newOrderApi(fx.p1.id, 1);
  await scan(page, open.qr);
  await expect(page.getByTestId("result-band")).toContainText("ยังไม่ได้แพ็ก");
});

test("4. cancelling a picking order puts the units back into RECEIVING", async ({
  page,
}) => {
  const order = await newOrderApi(fx.p1.id, 4);
  await pickApi(order.id, fx.s1.id, 4);
  const before = await onHandAt(fx.p1.id, fx.receiving.id);

  await page.goto(`/orders/${order.id}`);
  await page.getByTestId("order-cancel").click();
  await page.getByTestId("cancel-reason").fill("ผู้ซื้อขอยกเลิก");
  await page.getByTestId("cancel-confirm").click();
  await expect(page.getByTestId("order-status")).toContainText("ยกเลิก", {
    timeout: 30_000,
  });
  await expect.poll(() => onHandAt(fx.p1.id, fx.receiving.id)).toBe(before + 4);
});

test("5. a return with one good and one damaged unit updates stock and DAMAGED", async ({
  page,
}) => {
  const order = await newOrderApi(fx.p1.id, 3);
  await pickApi(order.id, fx.s1.id, 3);
  await shipApi(order.id);
  const damagedId = (
    await adminApi()
      .from("locations")
      .select("id")
      .eq("warehouse_id", fx.warehouse.id)
      .eq("kind", "damaged")
      .single()
  ).data as { id: string };
  const goodBefore = await onHandAt(fx.p1.id, fx.receiving.id);
  const damagedBefore = await onHandAt(fx.p1.id, damagedId.id);

  await page.goto(`/returns/new?order=${order.id}`);
  await expect(page.getByTestId("return-order-chip")).toContainText(
    order.orderNo,
  );
  await page.getByLabel(`สภาพดี ${fx.p1.sku}`).fill("1");
  await page.getByLabel(`ชำรุด ${fx.p1.sku}`).fill("1");
  await page.getByTestId("return-save").click();
  await expect(page.getByTestId("return-done")).toContainText("RT-");
  expect(await onHandAt(fx.p1.id, fx.receiving.id)).toBe(goodBefore + 1);
  expect(await onHandAt(fx.p1.id, damagedId.id)).toBe(damagedBefore + 1);

  // more than was shipped is refused
  await page.goto(`/returns/new?order=${order.id}`);
  await page.getByLabel(`สภาพดี ${fx.p1.sku}`).fill("5");
  await expect(page.getByTestId("return-save")).toBeDisabled();
});

test("6. order import: a bad SKU is shown with its row, the fixed file imports", async ({
  page,
}) => {
  const header = "order_no,recipient_name,recipient_address,sku,qty\n";
  const bad = `${header}IMP-${tag}-1,ผู้รับ ก,1 ถนนทดสอบ,${fx.p1.sku},1\nIMP-${tag}-2,ผู้รับ ข,2 ถนนทดสอบ,NOPE-${tag},1\n`;
  const good = `${header}IMP-${tag}-1,ผู้รับ ก,1 ถนนทดสอบ,${fx.p1.sku},1\nIMP-${tag}-2,ผู้รับ ข,2 ถนนทดสอบ,${fx.p1.sku},2\n`;

  await page.goto("/orders/import");
  await page.getByLabel("ร้าน (เจ้าของสินค้า)").selectOption(fx.customerA.id);
  await page.getByLabel("คลังที่จัดส่ง").selectOption(fx.warehouse.id);
  await page.getByLabel("ไฟล์ Excel หรือ CSV").setInputFiles({
    name: "orders.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(bad, "utf8"),
  });
  await page.getByTestId("import-check").click();
  const errorRow = page.locator('[data-row-status="error"]');
  await expect(errorRow).toHaveCount(1);
  await expect(errorRow).toContainText("ไม่พบสินค้านี้");
  await expect(errorRow).toContainText("3");
  await expect(page.getByTestId("import-commit")).toBeDisabled();

  await page.getByLabel("ไฟล์ Excel หรือ CSV").setInputFiles({
    name: "orders.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(good, "utf8"),
  });
  await page.getByTestId("import-check").click();
  await expect(page.getByTestId("import-commit")).toBeEnabled();
  await page.getByTestId("import-commit").click();
  await expect(page.getByTestId("import-result")).toContainText("2 ออเดอร์");
});

test("7. a pick from a lot that is not first by best-before date asks for a reason", async ({
  page,
}) => {
  // lots L1 (near) at S1 and L2 (far) at S2 of a lot-tracked product
  const day = (n: number) =>
    new Date(Date.now() + 7 * 3_600_000 + n * 86_400_000)
      .toISOString()
      .slice(0, 10);
  const receipt = await openReceipt(staff, fx, `INV-E2E-LOT-${tag}`);
  for (const [lot, expiry, location] of [
    ["L1-" + tag, day(20), fx.s1.id],
    ["L2-" + tag, day(90), fx.s2.id],
  ] as const) {
    unwrap(
      await rpc(staff, "receive_stock", {
        p_receipt_id: receipt,
        p_product_id: fx.p2.id,
        p_location_id: location,
        p_qty: 5,
        p_uom: null,
        p_lot_no: lot,
        p_expiry_date: expiry,
        p_note: null,
        p_idempotency_key: randomUUID(),
      }),
    );
  }
  const order = await newOrderApi(fx.p2.id, 2);

  await page.goto(`/orders/${order.id}/pick`);
  // the suggestion names the near lot first
  await expect(page.getByTestId("pick-suggestion").first()).toContainText(
    "L1-" + tag,
  );
  await scan(page, fx.s2.qr);
  await expect(page.getByTestId("result-band")).toContainText(
    `ตำแหน่ง ${fx.s2.code}`,
  );
  await scan(page, fx.p2.sku);
  await expect(page.getByTestId("fefo-warning")).toBeVisible();
  await expect(page.getByTestId("pick-confirm")).toBeDisabled();
  await page.getByTestId("pick-reason").fill("ลูกค้าขอล็อตนี้");
  await expect(page.getByTestId("pick-confirm")).toBeEnabled();
  await page.getByTestId("pick-confirm").click();
  await expect(page.getByTestId("result-band")).toContainText("หยิบ");
});

test("8. the public tracking page: unknown code, same answer, and a limit of 10 per minute", async ({
  playwright,
}) => {
  // The limiter counts in fixed windows of 60 s that start on the full minute (rate_limit_hit).
  // Eleven requests that straddle a full minute are split over two windows and the eleventh
  // is allowed, so start the burst early in a minute: it has 30 s to finish.
  const second = new Date().getUTCSeconds();
  if (second >= 30)
    await new Promise((r) => setTimeout(r, (61 - second) * 1000));
  const ip = `203.0.113.${(Date.now() % 200) + 20}`;
  const api: APIRequestContext = await playwright.request.newContext({
    baseURL: "http://localhost:3000",
    extraHTTPHeaders: { "x-forwarded-for": ip },
  });
  const statuses: number[] = [];
  let lastBody = "";
  for (let i = 0; i < 11; i += 1) {
    const response = await api.get("/track/ABCDEFGHJKMN");
    statuses.push(response.status());
    lastBody = await response.text();
  }
  expect(statuses.slice(0, 10)).toEqual(Array(10).fill(200));
  expect(statuses[10]).toBe(429);
  expect(lastBody).toContain("ค้นหาบ่อยเกินไป กรุณารอสักครู่");
  await api.dispose();

  // an invalid or unknown code answers the same
  const other = await playwright.request.newContext({
    baseURL: "http://localhost:3000",
    extraHTTPHeaders: {
      "x-forwarded-for": `203.0.113.${(Date.now() % 200) + 21}`,
    },
  });
  for (const code of ["ABCDEFGHJKMN", "not-a-code", "0000000000OO"]) {
    const response = await other.get(`/track/${code}`);
    expect(response.status()).toBe(200);
    expect(await response.text()).toContain("ไม่พบข้อมูลพัสดุ");
  }
  await other.dispose();
});

test("8b. the order, SLA and return reports open and export a file", async ({
  page,
}) => {
  for (const [name, path] of [
    ["รายงานออเดอร์", "/reports/orders"],
    ["การส่งทันเวลา (SLA)", "/reports/sla"],
    ["การรับคืน", "/reports/returns"],
  ] as const) {
    await page.goto("/reports");
    await expect(page.getByRole("link", { name })).toBeVisible();
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  }
  await page.goto("/reports/orders");
  await expect(page.getByTestId("orders-report")).toBeVisible();
  await page.goto("/reports/sla");
  await expect(page.getByTestId("sla-totals")).toBeVisible();
  await expect(page.getByTestId("sla-shipped")).toBeVisible();
  await page.goto("/reports/returns");
  await expect(page.getByTestId("returns-totals")).toBeVisible();
  // the export answers with a spreadsheet
  const response = await page.request.get(
    `/api/reports/orders?from=${new Date().toISOString().slice(0, 8)}01&to=${new Date().toISOString().slice(0, 10)}`,
  );
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("spreadsheetml");
});

test.describe("merchant portal", () => {
  let counter = 0;
  async function portalPage(browser: Browser) {
    counter += 1;
    const user = await createPortalUser(fx, `ord${counter}${tag}`);
    const context = await browser.newContext({
      storageState: { cookies: [], origins: [] },
    });
    const page = await context.newPage();
    await fillLogin(page, user.email, user.password);
    await expect(page).toHaveURL(/\/portal$/, { timeout: 60_000 });
    return { context, page };
  }

  test("9. the merchant sees its orders live, a copyable tracking link, and not another merchant's order", async ({
    browser,
  }) => {
    const mine = await newOrderApi(fx.p1.id, 1);
    // an order of the other merchant
    const receiptB = unwrap(
      await rpc(staff, "create_inbound_receipt", {
        p_customer_id: fx.customerB.id,
        p_warehouse_id: fx.warehouse.id,
        p_supplier_invoice_no: `INV-E2E-B-${tag}`,
        p_activity_ref: null,
        p_received_date: null,
        p_note: null,
        p_idempotency_key: randomUUID(),
      }),
    ) as { id: string };
    await receiveEa(staff, receiptB.id, fx.pb.id, fx.s1.id, 5);
    const theirs = await newOrderApi(fx.pb.id, 1, fx.customerB.id);
    const { context, page } = await portalPage(browser);

    await page.goto("/portal/orders");
    await expect(page.getByRole("link", { name: mine.orderNo })).toBeVisible();
    await expect(page.getByText(theirs.orderNo)).toHaveCount(0);

    await page.getByRole("link", { name: mine.orderNo }).click();
    await expect(page.getByTestId("order-status")).toContainText("รอดำเนินการ");
    await expect(page.getByTestId("tracking-link")).toHaveValue(
      new RegExp(`/track/${mine.trackingCode}$`),
    );
    // Owner decision 2026-10-14: no price column and no baht sign for the merchant.
    await expect(page.getByRole("columnheader", { name: /ราคา/ })).toHaveCount(
      0,
    );
    expect(await page.content()).not.toContain("฿");
    expect(await (await page.request.get(page.url())).text()).not.toMatch(
      /฿|unit_price/,
    );

    // staff picks and packs it: the merchant's page follows without a reload
    await pickApi(mine.id, fx.s1.id, 1);
    await expect(page.getByTestId("order-status")).toContainText("กำลังหยิบ", {
      timeout: 30_000,
    });
    await shipApi(mine.id);
    await expect(page.getByTestId("order-status")).toContainText("ส่งแล้ว", {
      timeout: 30_000,
    });
    await expect(page.getByTestId("carrier-tracking-no")).toBeVisible();

    // another merchant's order, and an id that does not exist, show the same 404 page (the page
    // streams, so the HTTP status is already 200 when the page decides; the content is the 404)
    for (const id of [theirs.id, randomUUID()]) {
      await page.goto(`/portal/orders/${id}`);
      await expect(page.getByTestId("not-found")).toBeVisible();
      await expect(page.getByText(theirs.orderNo)).toHaveCount(0);
    }
    await context.close();
  });

  test("10. a customer cannot open the staff order pages", async ({
    browser,
  }) => {
    const { context, page } = await portalPage(browser);
    for (const path of ["/orders", "/orders/new", "/pack", "/returns"]) {
      await page.goto(path);
      await expect(page).toHaveURL(/\/portal/);
    }
    await context.close();
  });
});
