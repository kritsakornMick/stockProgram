import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";

import { devices, expect, test, type Page } from "@playwright/test";

import { rpc } from "../../src/lib/supabase/rpc";
import { storageStatePath } from "./auth-state";
import { adminApi, fillLogin } from "./helpers";
import {
  createPortalUser,
  openReceipt,
  receiveEa,
  signInSeed,
  type Api,
  type PortalUser,
} from "./realtime-helpers";
import { createStockFixture, type StockFixture } from "./stock-fixtures";

// Carrier-ready (stage A): the printable slips with a QR, the dispatch scan screen, the tracking
// number file import and the event timeline. Everything is named E2E-... and removed by the
// global teardown. Screenshots go to docs/screenshots/carrier-ready/.

test.describe.configure({ mode: "serial" });
test.use({ storageState: storageStatePath("STAFF") });

let fx: StockFixture;
let tag = "";
let staff: Api;
let portal: PortalUser;
let projectName = "";

type Made = { issueId: string; issueNo: string; name: string };
const made: Record<string, Made> = {};

const SHOTS = "docs/screenshots/carrier-ready";

test.beforeAll(async ({}, testInfo) => {
  projectName = testInfo.project.name === "mobile" ? "mobile" : "desktop";
  tag =
    `CR${projectName === "mobile" ? "M" : "D"}${Date.now().toString(36).slice(-5)}`.toUpperCase();
  mkdirSync(SHOTS, { recursive: true });
  fx = await createStockFixture(tag);
  portal = await createPortalUser(fx, tag);
  staff = await signInSeed("STAFF");
  const receipt = await openReceipt(staff, fx, `INV-E2E-CR-${tag}`);
  await receiveEa(staff, receipt, fx.p1.id, fx.s1.id, 200);
});

async function makeShipment(key: string, qty = 2): Promise<Made> {
  const name = `ผู้รับ ${key} ${tag}`;
  const { data, error } = await rpc(staff, "ship_out", {
    p_customer_id: fx.customerA.id,
    p_warehouse_id: fx.warehouse.id,
    p_recipient: {
      name,
      phone: "0812345678",
      address: "1 ถนนทดสอบ แขวงตัวอย่าง เขตตัวอย่าง กรุงเทพฯ",
      postcode: "10110",
    },
    p_carrier: null,
    p_tracking: null,
    p_lines: [{ product_id: fx.p1.id, qty }],
    p_note: null,
    p_idempotency_key: randomUUID(),
  });
  if (error) throw new Error(`ship_out failed: ${error.message}`);
  const result = data as { issue_id: string; issue_no: string };
  const item = { issueId: result.issue_id, issueNo: result.issue_no, name };
  made[key] = item;
  return item;
}

async function scan(page: Page, code: string) {
  const input = page.getByTestId("scan-input");
  await input.fill(code);
  await input.press("Enter");
}

async function todayCount(page: Page): Promise<number> {
  const text = await page.getByTestId("scan-today-count").innerText();
  return Number(text.replace(/[^0-9]/g, ""));
}

test("1. the slips page prints one slip per shipment with a QR, and the list selects them", async ({
  page,
}) => {
  const a = await makeShipment("slip1", 3);
  const b = await makeShipment("slip2", 1);

  await page.goto(`/shipments/slips?id=${a.issueId}&id=${b.issueId}`);
  await expect(page.getByTestId("slip-sheet")).toBeVisible();
  await expect(page.getByTestId("slip-count")).toContainText("2 ใบ");
  await expect(page.getByTestId("slip")).toHaveCount(2);
  await expect(page.getByTestId("qr-svg")).toHaveCount(2);
  await expect(page.getByTestId("qr-svg").first().locator("svg")).toBeVisible();
  await expect(
    page.locator(`[data-issue-no="${a.issueNo}"]`).getByTestId("slip-issue-no"),
  ).toHaveText(a.issueNo);
  await expect(page.getByTestId("slip").first()).toContainText(fx.p1.sku);
  await expect(page.getByTestId("slip").first()).toContainText("×3");
  await expect(page.getByTestId("slip").first()).toContainText("0812345678");
  expect(await page.content()).not.toMatch(/฿|unit_cost|unit_price/);
  await page.screenshot({
    path: `${SHOTS}/slips-${projectName}.png`,
    fullPage: true,
  });

  // nothing chosen prints nothing; "all waiting" is explicit
  await page.goto("/shipments/slips");
  await expect(page.getByTestId("slip-count")).toContainText("0 ใบ");
  await page.goto(`/shipments/slips?scope=pending&customer=${fx.customerA.id}`);
  await expect(page.getByTestId("slip").first()).toBeVisible();
  expect(await page.getByTestId("slip").count()).toBeGreaterThanOrEqual(2);

  // from the list: tick a shipment, print the chosen ones
  await page.goto(`/shipments?q=${encodeURIComponent(a.name)}`);
  await page.getByTestId("slip-select").first().check();
  await page.getByRole("button", { name: "พิมพ์ใบปะหน้าที่เลือก" }).click();
  await expect(page).toHaveURL(/\/shipments\/slips\?.*id=/);
  await expect(page.getByTestId("slip")).toHaveCount(1);
  await expect(page.getByTestId("slip-issue-no")).toHaveText(a.issueNo);
});

test("2. dispatch scan: slip, then label; a duplicate number is refused; the counter and the list follow", async ({
  page,
}) => {
  const s1 = await makeShipment("scan1", 4);
  const s2 = await makeShipment("scan2", 1);
  const s3 = await makeShipment("scan3", 2);
  const trk1 = `T${tag}A1`;
  const trk2 = `T${tag}A2`;

  await page.goto("/shipments");
  await page.getByTestId("open-dispatch-scan").click();
  await expect(page).toHaveURL(/\/shipments\/scan$/);
  await expect(
    page.getByRole("heading", { name: "ยิงส่งมอบขนส่ง" }),
  ).toBeVisible();

  // the carrier is remembered in this browser
  await page.getByTestId("scan-carrier").selectOption("FLASH");
  await page.reload();
  await expect(page.getByTestId("scan-carrier")).toHaveValue("FLASH");

  // step 1: the slip. The recipient and the items are shown to double-check the parcel.
  const before = await todayCount(page);
  await scan(page, s1.issueNo);
  const current = page.getByTestId("scan-current");
  await expect(current).toContainText(s1.issueNo);
  await expect(current).toContainText(s1.name);
  await expect(current).toContainText("0812345678");
  await expect(current).toContainText(fx.p1.sku);
  await expect(current).toContainText("×4");

  // step 2: the label. Big green answer, the field is ready for the next parcel.
  await scan(page, trk1);
  const result = page.getByTestId("scan-result");
  await expect(result).toHaveAttribute("data-kind", "success");
  await expect(result).toContainText("ผูกแล้ว ✓");
  await expect(result).toContainText(trk1);
  await expect(page.getByTestId("scan-current")).toHaveCount(0);
  await expect(page.getByTestId("scan-input")).toBeFocused();
  await expect.poll(() => todayCount(page)).toBeGreaterThanOrEqual(before + 1);
  await page.screenshot({
    path: `${SHOTS}/scan-success-${projectName}.png`,
    fullPage: true,
  });

  // the same label number on another shipment is refused, and says where it is
  await scan(page, s2.issueNo);
  await expect(page.getByTestId("scan-current")).toContainText(s2.issueNo);
  const afterOne = await todayCount(page);
  await scan(page, trk1);
  await expect(result).toHaveAttribute("data-kind", "error");
  await expect(result).toContainText("ถูกใช้กับรายการส่งอื่นแล้ว");
  await expect(result).toContainText(s1.issueNo);
  await expect(page.getByTestId("scan-current")).toContainText(s2.issueNo);
  expect(await todayCount(page)).toBe(afterOne);
  await page.screenshot({
    path: `${SHOTS}/scan-error-${projectName}.png`,
    fullPage: true,
  });

  // a bad barcode is a red answer too; the right one then works
  await scan(page, "no/good");
  await expect(result).toHaveAttribute("data-kind", "error");
  await scan(page, trk2);
  await expect(result).toHaveAttribute("data-kind", "success");
  await expect
    .poll(() => todayCount(page))
    .toBeGreaterThanOrEqual(afterOne + 1);

  // the shipments are really tied
  await page.goto(`/shipments/${s2.issueId}`);
  await expect(page.getByTestId("shipment-status")).toContainText("ส่งแล้ว");
  await expect(page.getByTestId("shipment-history")).toContainText(
    "ส่งให้ขนส่งแล้ว",
  );

  // find by part of the name (no Enter): suggestions, then pick one
  await page.goto("/shipments/scan");
  await page.getByTestId("scan-input").fill(`scan3 ${tag}`.toLowerCase());
  await expect(page.getByTestId("scan-candidate")).toHaveCount(1);
  await page.getByTestId("scan-candidate").click();
  await expect(page.getByTestId("scan-current")).toContainText(s3.issueNo);
  await page.getByRole("button", { name: "เลือกรายการอื่น" }).click();

  // "ยังไม่ได้ยิง": waiting shipments, filtered by customer; click one to load it
  await page.getByTestId("scan-customer").selectOption(fx.customerA.id);
  const row = page.getByTestId("unscanned-row").filter({ hasText: s3.issueNo });
  await expect(row).toHaveCount(1);
  await expect(
    page.getByTestId("unscanned-row").filter({ hasText: s1.issueNo }),
  ).toHaveCount(0);
  await row.click();
  await expect(page.getByTestId("scan-current")).toContainText(s3.issueNo);
  await page.screenshot({
    path: `${SHOTS}/scan-unscanned-${projectName}.png`,
    fullPage: true,
  });

  // the sound can be muted
  await page.getByTestId("scan-sound").click();
  await expect(page.getByTestId("scan-sound")).toContainText("ปิด");
});

function csv(rows: string[]): {
  name: string;
  mimeType: string;
  buffer: Buffer;
} {
  return {
    name: "tracking.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      ["เลขที่รายการ,ขนส่ง,เลขพัสดุ", ...rows].join("\n"),
      "utf8",
    ),
  };
}

test("3. the tracking file import shows the bad rows, saves nothing, then imports a good file", async ({
  page,
}) => {
  const s4 = await makeShipment("imp4");
  const s5 = await makeShipment("imp5");
  const taken = `T${tag}A1`;
  const trk4 = `T${tag}I4`;
  const trk5 = `T${tag}I5`;

  await page.goto("/shipments");
  await page.getByTestId("open-import-tracking").click();
  await expect(page).toHaveURL(/\/shipments\/import-tracking$/);

  // a bad file: a good row, an unknown issue, a number another shipment has, a bad number
  await page
    .getByLabel("ไฟล์ Excel หรือ CSV")
    .setInputFiles(
      csv([
        `${s4.issueNo},FLASH,${trk4}`,
        "GI-20990101-0001,FLASH,TH999999",
        `${s5.issueNo},FLASH,${taken}`,
        `${s5.issueNo},DHL,${trk5}`,
        `${s5.issueNo},FLASH,a/b`,
      ]),
    );
  await page.getByTestId("tracking-import-check").click();
  const preview = page.getByTestId("tracking-import-preview");
  await expect(preview).toBeVisible();
  await expect(preview.locator('[data-row-status="error"]')).toHaveCount(4);
  await expect(preview.locator('[data-row-status="ok"]')).toHaveCount(1);
  await expect(preview).toContainText("ไม่พบเลขที่รายการนี้ในระบบ");
  await expect(preview).toContainText("ถูกใช้แล้วกับรายการ");
  await expect(preview).toContainText('ไม่รู้จัก "DHL"');
  await expect(page.getByTestId("tracking-import-commit")).toBeDisabled();
  await page.screenshot({
    path: `${SHOTS}/import-tracking-preview-${projectName}.png`,
    fullPage: true,
  });

  // nothing was saved
  await page.goto(`/shipments/${s4.issueId}`);
  await expect(page.getByTestId("shipment-status")).toContainText("รอส่ง");

  // the good file: one with a carrier name in Thai, one using the default carrier
  await page.goto("/shipments/import-tracking");
  await page.getByLabel("ขนส่งเริ่มต้น", { exact: false }).selectOption("JT");
  await page
    .getByLabel("ไฟล์ Excel หรือ CSV")
    .setInputFiles(
      csv([`${s4.issueNo},แฟลช,${trk4}`, `${s5.issueNo},,${trk5}`]),
    );
  await page.getByTestId("tracking-import-check").click();
  await expect(
    page
      .getByTestId("tracking-import-preview")
      .locator('[data-row-status="ok"]'),
  ).toHaveCount(2);
  await page.getByTestId("tracking-import-commit").click();
  await expect(page.getByTestId("tracking-import-result")).toContainText(
    "นำเข้าสำเร็จ 2 แถว",
  );

  await page.goto(`/shipments/${s4.issueId}`);
  await expect(page.getByTestId("shipment-status")).toContainText("ส่งแล้ว");
  await expect(page.getByText(trk4).first()).toBeVisible();
  await expect(page.getByTestId("shipment-history")).toContainText(
    "นำเข้าไฟล์",
  );
  await page.goto(`/shipments/${s5.issueId}`);
  await expect(page.getByText("J&T Express").first()).toBeVisible();

  // the template downloads
  const template = await page.request.get(
    "/api/shipments/import-tracking/template",
  );
  expect(template.status()).toBe(200);
  expect(template.headers()["content-type"]).toContain("spreadsheetml");
});

test("4. the customer's shipment page shows the event timeline, and never the carrier payload", async ({
  browser,
  page,
}) => {
  const trk = `T${tag}A1`;
  const s1 = made["scan1"];
  if (!s1) throw new Error("test 2 must run first");

  // a carrier event arrives (the secret-key client, like the polling route)
  const { data, error } = await adminApi().rpc("ingest_carrier_events", {
    p_events: [
      {
        carrier: "FLASH",
        tracking_no: trk,
        occurred_at: new Date(Date.now() - 10_000).toISOString(),
        code: "in_transit",
        message: "ถึงศูนย์คัดแยกบางนา",
        location: "บางนา",
        raw: { secret_field: "RAW-PAYLOAD-E2E" },
      },
      {
        carrier: "FLASH",
        tracking_no: trk,
        occurred_at: new Date(Date.now() - 2_000).toISOString(),
        code: "delivered",
        message: "ผู้รับเซ็นรับแล้ว",
        raw: { secret_field: "RAW-PAYLOAD-E2E" },
      },
    ],
  });
  expect(error).toBeNull();
  expect(data).toMatchObject({ inserted: 2, delivered: 1 });

  const context = await browser.newContext({
    ...devices[projectName === "mobile" ? "Pixel 7" : "Desktop Chrome"],
    baseURL: "http://localhost:3000",
  });
  const owner = await context.newPage();
  try {
    await fillLogin(owner, portal.email, portal.password);
    await expect(owner).toHaveURL(/\/portal$/);
    await owner.goto(`/portal/shipments/${s1.issueNo}`);
    const timeline = owner.getByTestId("shipment-timeline");
    await expect(timeline).toBeVisible();
    await expect(timeline).toContainText("สร้างรายการส่ง");
    await expect(timeline).toContainText("ส่งให้ขนส่งแล้ว");
    await expect(timeline).toContainText("Flash Express");
    await expect(timeline).toContainText("ถึงศูนย์คัดแยกบางนา");
    await expect(timeline).toContainText("บางนา");
    await expect(timeline).toContainText("ถึงผู้รับแล้ว");
    await expect(timeline).toContainText("ผู้รับเซ็นรับแล้ว");
    const html = await owner.content();
    expect(html).not.toContain("RAW-PAYLOAD-E2E");
    expect(html).not.toContain("secret_field");
    const server = await owner.request.get(`/portal/shipments/${s1.issueNo}`);
    expect(await server.text()).not.toContain("RAW-PAYLOAD-E2E");
    await owner.screenshot({
      path: `${SHOTS}/portal-timeline-${projectName}.png`,
      fullPage: true,
    });
  } finally {
    await context.close();
  }

  // staff see the same history with who reported it, and the status moved by itself
  await page.goto(`/shipments/${s1.issueId}`);
  await expect(page.getByTestId("shipment-status")).toContainText("ถึงแล้ว");
  const history = page.getByTestId("shipment-history");
  await expect(history).toContainText("ขนส่งแจ้ง");
  await expect(history).toContainText("ผู้รับเซ็นรับแล้ว");
  expect(await page.content()).not.toContain("RAW-PAYLOAD-E2E");
  await page.screenshot({
    path: `${SHOTS}/staff-history-${projectName}.png`,
    fullPage: true,
  });
});
