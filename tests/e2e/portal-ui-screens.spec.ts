import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";

import {
  devices,
  expect,
  test,
  type Browser,
  type BrowserContextOptions,
  type Page,
} from "@playwright/test";
import sharp from "sharp";

import { connectDb } from "../../scripts/lib/db";
import { storageStatePath } from "./auth-state";
import { bangkokDate, fillLogin } from "./helpers";
import {
  createPortalUser,
  openReceipt,
  receiveEa,
  signInSeed,
  type Api,
} from "./realtime-helpers";
import { createStockFixture, type StockFixture } from "./stock-fixtures";

// Screenshots of the customer portal for the portal-ui review (docs/screenshots/portal-ui/). Not a
// test of behaviour: it runs only when asked, in one project, and writes into the folder named by
// PORTAL_SCREENS ("before" or "after"):
//   PORTAL_SCREENS=after npx playwright test portal-ui-screens --project desktop-chromium
// The seeded brand customer (CUSTOMER_BRAND) shows the stock, the received goods and an empty
// shipments tab. It has no shipments, and its demo data must not change, so the shipment screens use
// an E2E merchant of their own (removed by the global teardown; the proof files are removed here).

const mode = process.env.PORTAL_SCREENS;
test.skip(
  mode !== "before" && mode !== "after",
  "screenshots only: set PORTAL_SCREENS=before|after",
);

const SIZES: { name: string; options: BrowserContextOptions }[] = [
  {
    name: "desktop",
    options: {
      ...devices["Desktop Chrome"],
      viewport: { width: 1440, height: 900 },
    },
  },
  {
    name: "mobile",
    options: {
      ...devices["Pixel 7"],
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
    },
  },
];

const r2Configured = [
  "R2_ACCOUNT_ID",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "R2_BUCKET",
].every((key) => Boolean(process.env[key]));

type Shipments = { withProofs: { id: string; no: string }; ids: string[] };

function unwrap<T>(result: {
  data: unknown;
  error: { message: string } | null;
}) {
  if (result.error) throw new Error(result.error.message);
  return result.data as T;
}

async function ship(
  staff: Api,
  fx: StockFixture,
  recipient: { name: string; phone: string; address: string; postcode: string },
  lines: { product_id: string; qty: number }[],
  carrier: string | null,
  tracking: string | null,
  activity: string | null,
): Promise<{ id: string; no: string }> {
  const created = unwrap<{ issue_id: string; issue_no: string }>(
    await staff.rpc("ship_out", {
      p_customer_id: fx.customerA.id,
      p_warehouse_id: fx.warehouse.id,
      p_recipient: recipient,
      p_carrier: carrier ?? "",
      p_tracking: tracking ?? "",
      p_lines: lines,
      p_note: "",
      p_idempotency_key: randomUUID(),
      p_activity_ref: activity ?? undefined,
    }),
  );
  return { id: created.issue_id, no: created.issue_no };
}

async function setStatus(staff: Api, id: string, status: string, note = "") {
  unwrap(
    await staff.rpc("set_shipment_status", {
      p_issue_id: id,
      p_status: status,
      p_note: note,
      p_idempotency_key: randomUUID(),
    }),
  );
}

async function proofPhoto(hue: number): Promise<Buffer> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600">
    <rect width="800" height="600" fill="hsl(${hue},35%,82%)"/>
    <rect x="250" y="170" width="300" height="240" rx="12" fill="hsl(30,45%,62%)"/>
    <rect x="250" y="170" width="300" height="60" fill="hsl(30,45%,52%)"/>
    <rect x="370" y="170" width="60" height="240" fill="hsl(40,60%,80%)"/>
  </svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 80 }).toBuffer();
}

async function createShipments(
  browser: Browser,
  fx: StockFixture,
  tag: string,
): Promise<Shipments> {
  const staff = await signInSeed("STAFF");
  const receipt = await openReceipt(staff, fx, `E2E-UI-INV-${tag}`);
  unwrap(
    await staff.rpc("receive_stock", {
      p_receipt_id: receipt,
      p_product_id: fx.p2.id,
      p_location_id: fx.s1.id,
      p_qty: 40,
      p_note: "",
      p_uom: "EA",
      p_lot_no: `LOT-${tag}`,
      p_expiry_date: bangkokDate(20),
      p_idempotency_key: randomUUID(),
    }),
  );
  await receiveEa(staff, receipt, fx.p1.id, fx.s1.id, 60);

  const activity = "แจกตัวอย่างงาน Pet Expo";
  const delivered = await ship(
    staff,
    fx,
    {
      name: "คุณสมชาย ใจดี",
      phone: "0812345678",
      address: "99/1 ถนนสุขุมวิท แขวงคลองตัน เขตคลองเตย กรุงเทพฯ",
      postcode: "10110",
    },
    [
      { product_id: fx.p2.id, qty: 4 },
      { product_id: fx.p1.id, qty: 6 },
    ],
    "FLASH",
    `TH${tag.replace(/[^A-Z0-9]/g, "").slice(-10)}A`,
    activity,
  );
  await setStatus(staff, delivered.id, "delivered");
  const shipped = await ship(
    staff,
    fx,
    {
      name: "บริษัท เพ็ทช็อป จำกัด",
      phone: "021234567",
      address: "12 หมู่ 3 ตำบลบางพูด อำเภอปากเกร็ด นนทบุรี",
      postcode: "11120",
    },
    [{ product_id: fx.p1.id, qty: 12 }],
    "KERRY",
    `KEX${tag.replace(/[^A-Z0-9]/g, "").slice(-9)}`,
    null,
  );
  const pending = await ship(
    staff,
    fx,
    {
      name: "คุณวิภา รักสัตว์",
      phone: "0898765432",
      address: "5 ซอยอารีย์ 2 แขวงสามเสนใน เขตพญาไท กรุงเทพฯ",
      postcode: "10400",
    },
    [{ product_id: fx.p2.id, qty: 2 }],
    null,
    null,
    activity,
  );
  const returned = await ship(
    staff,
    fx,
    {
      name: "คุณอนันต์ มีสุข",
      phone: "0861112222",
      address: "88 ถนนนิมมานเหมินท์ ตำบลสุเทพ อำเภอเมือง เชียงใหม่",
      postcode: "50200",
    },
    [{ product_id: fx.p1.id, qty: 3 }],
    "THAIPOST",
    `EV${tag.replace(/[^A-Z0-9]/g, "").slice(-7)}TH`,
    null,
  );
  await setStatus(staff, returned.id, "returned", "ไม่มีผู้รับที่บ้าน");

  if (r2Configured) {
    const context = await browser.newContext({
      storageState: storageStatePath("STAFF"),
      baseURL: "http://localhost:3000",
    });
    try {
      for (const [index, hue] of [190, 40].entries()) {
        const response = await context.request.post(
          `/api/shipments/${delivered.id}/proofs`,
          {
            multipart: {
              idempotencyKey: randomUUID(),
              note: index === 0 ? "ผู้รับเซ็นรับแล้ว" : "",
              file: {
                name: `proof-${index + 1}.jpg`,
                mimeType: "image/jpeg",
                buffer: await proofPhoto(hue),
              },
            },
          },
        );
        expect(response.status()).toBe(200);
      }
    } finally {
      await context.close();
    }
  }
  return {
    withProofs: delivered,
    ids: [delivered.id, shipped.id, pending.id, returned.id],
  };
}

async function removeProofFiles(issueIds: string[]) {
  if (!r2Configured || issueIds.length === 0) return;
  const db = await connectDb();
  try {
    const rows = await db.query<{ id: string; file_key: string }>(
      "select id, file_key from public.shipment_proofs where issue_id = any($1::uuid[])",
      [issueIds],
    );
    const { S3Client, DeleteObjectCommand } =
      await import("@aws-sdk/client-s3");
    const client = new S3Client({
      region: "auto",
      endpoint: `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId: process.env.R2_ACCESS_KEY_ID ?? "",
        secretAccessKey: process.env.R2_SECRET_ACCESS_KEY ?? "",
      },
    });
    for (const row of rows.rows) {
      await client.send(
        new DeleteObjectCommand({
          Bucket: process.env.R2_BUCKET ?? "",
          Key: row.file_key,
        }),
      );
    }
  } finally {
    await db.end();
  }
}

async function settle(page: Page) {
  await page.waitForLoadState("networkidle");
  await page.addStyleTag({
    content: "nextjs-portal { display: none !important; }",
  });
  await page.evaluate(() => document.fonts.ready);
  // Lazy thumbnails and proof photos finish loading.
  await page.waitForTimeout(800);
}

async function shoot(page: Page, size: string, name: string) {
  await settle(page);
  await page.screenshot({
    path: `docs/screenshots/portal-ui/${mode}/${name}-${size}.png`,
    fullPage: true,
  });
}

test("portal screenshots", async ({ browser }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-chromium", "one project only");
  test.setTimeout(900_000);
  mkdirSync(`docs/screenshots/portal-ui/${mode}`, { recursive: true });

  const tag = `UI${Date.now().toString(36).toUpperCase()}`;
  const fx = await createStockFixture(tag);
  const owner = await createPortalUser(fx, tag);
  let shipments: Shipments | null = null;
  try {
    shipments = await createShipments(browser, fx, tag);
    const from = bangkokDate(-365);
    const to = bangkokDate();

    for (const size of SIZES) {
      // The seeded brand customer: stock, received goods, and an empty shipments tab.
      const brand = await browser.newContext({
        ...size.options,
        storageState: storageStatePath("CUSTOMER_BRAND"),
        baseURL: "http://localhost:3000",
      });
      try {
        const page = await brand.newPage();
        await page.goto("/portal");
        await expect(page.getByTestId("portal-stock-table")).toBeVisible();
        await shoot(page, size.name, "stock");
        await page.goto(`/portal?tab=received&from=${from}&to=${to}`);
        await expect(page.getByTestId("portal-received")).toBeVisible();
        await shoot(page, size.name, "received");
        await page.goto("/portal?tab=shipments");
        await expect(page.getByTestId("portal")).toBeVisible();
        await shoot(page, size.name, "empty-shipments");
      } finally {
        await brand.close();
      }

      // The E2E merchant: shipments, the shipment page with its proofs, the shipment-lines report.
      const merchant = await browser.newContext({
        ...size.options,
        storageState: { cookies: [], origins: [] },
        baseURL: "http://localhost:3000",
      });
      try {
        const page = await merchant.newPage();
        await fillLogin(page, owner.email, owner.password);
        await expect(page).toHaveURL(/\/portal$/, { timeout: 60_000 });
        await page.goto("/portal?tab=shipments");
        await expect(page.getByTestId("portal-shipments-table")).toBeVisible();
        await shoot(page, size.name, "shipments");
        await page.goto(
          `/portal/shipments/${encodeURIComponent(shipments.withProofs.no)}`,
        );
        await expect(page.getByTestId("shipment-proofs")).toBeVisible();
        await shoot(page, size.name, "shipment-detail");
        if (mode === "after" && r2Configured) {
          // The large view of a proof photo (added by the portal-ui work).
          await page
            .getByRole("button", { name: "ดูหลักฐาน 1 ขนาดใหญ่" })
            .click();
          await expect(page.getByTestId("proof-lightbox")).toBeVisible();
          await settle(page);
          await page.screenshot({
            path: `docs/screenshots/portal-ui/${mode}/shipment-proof-lightbox-${size.name}.png`,
          });
          await page.keyboard.press("Escape");
          await expect(page.getByTestId("proof-lightbox")).toHaveCount(0);
        }
        await page.goto("/portal/shipment-lines");
        await expect(page.getByTestId("shipment-lines-report")).toBeVisible();
        await shoot(page, size.name, "shipment-lines");
      } finally {
        await merchant.close();
      }
    }
  } finally {
    await removeProofFiles(shipments?.ids ?? []);
  }
});
