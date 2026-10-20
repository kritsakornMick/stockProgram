import { test, expect, type Page } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";
import { adminApi, fillLogin } from "./helpers";
import { storageStatePath } from "./auth-state";
import { connectDb } from "../../scripts/lib/db";
import { assertDevEnvironment } from "../../scripts/lib/guard";

type Login = { id: string; email: string; password: string };
let staff: Login;
let unflagged: Login;
let customer: Login;
let brand: string;
let foreign: string;
let member: string;
let foreignMember: string;
const token = randomUUID().slice(0, 8).toUpperCase();
const code = `E2E-CONS-${token}`;
async function ownUser(
  role: "staff" | "customer",
  customerId?: string,
): Promise<Login> {
  const email = `e2e-consumers-${randomUUID()}@seed.example.com`;
  const password = randomBytes(24).toString("base64url");
  const result = await adminApi().auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    app_metadata: { role, customer_id: customerId ?? null },
    user_metadata: { full_name: "ผู้ใช้ทดสอบผู้บริโภค" },
  });
  if (result.error || !result.data.user)
    throw Error("Cannot create consumer test user");
  return { id: result.data.user.id, email, password };
}
async function login(page: Page, user: Login, portal = false) {
  await fillLogin(page, user.email, user.password);
  await page.waitForURL(portal ? "**/portal" : "**/dashboard");
}
async function settle(page: Page) {
  await expect(page.getByTestId("consumer-workspace")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await expect(
    page.getByTestId("consumer-workspace").getByRole("alert"),
  ).toHaveCount(0);
}
async function chooseBrand(page: Page) {
  await page.getByLabel("แบรนด์", { exact: true }).selectOption(brand);
  await settle(page);
}
async function screenshot(page: Page, name: string, width: number) {
  await expect(page.getByTestId("consumer-workspace")).toBeVisible();
  await settle(page);
  await page.evaluate(() => document.fonts.ready);
  const dir = path.resolve("docs/screenshots/consumer-db");
  mkdirSync(dir, { recursive: true });
  await page.screenshot({
    path: path.join(dir, `${name}-${width}.png`),
    fullPage: true,
  });
}

test.beforeAll(async () => {
  assertDevEnvironment();
  if (process.env.SUPABASE_DEV_PROJECT_REF !== "prwxwecmfoudzkxdnqll")
    throw Error("Unexpected dev project");
  const api = adminApi();
  const a = await api
    .from("customers")
    .insert({ code, name: "แบรนด์ทดสอบผู้บริโภค" })
    .select("id")
    .single();
  const b = await api
    .from("customers")
    .insert({ code: `${code}-B`, name: "แบรนด์ทดสอบแยกข้อมูล" })
    .select("id")
    .single();
  if (a.error || b.error || !a.data || !b.data)
    throw Error("Cannot create consumer brands");
  brand = a.data.id;
  foreign = b.data.id;
  staff = await ownUser("staff");
  unflagged = await ownUser("staff");
  customer = await ownUser("customer", brand);
  const db = await connectDb();
  try {
    await db.query("begin");
    await db.query(
      "update public.profiles set must_change_password=false,consumer_access=(id=$1) where id=any($2::uuid[])",
      [staff.id, [staff.id, unflagged.id, customer.id]],
    );
    await db.query("select set_config('request.jwt.claims',$1,true)", [
      JSON.stringify({ sub: staff.id, role: "authenticated", aal: "aal1" }),
    ]);
    await db.query("set local role authenticated");
    const add = async (
      c: string,
      name: string,
      phone: string | null,
      email: string | null,
    ) =>
      (
        await db.query<{ r: { id: string } }>(
          "select public.consumer_upsert($1,null,$2,$3,$4,'{}','สร้างรายการทดสอบ', $5) r",
          [c, name, phone, email, randomUUID()],
        )
      ).rows[0]!.r.id;
    member = await add(brand, "สมาชิกทดสอบ ก", "0800000001", "a@example.com");
    await add(brand, "สมาชิกทดสอบ ข", null, "b@example.com");
    foreignMember = await add(
      foreign,
      "สมาชิกอีกแบรนด์",
      "0800000001",
      "a@example.com",
    );
    await db.query("commit");
  } catch {
    await db.query("rollback");
    throw Error("Cannot prepare consumer fixtures");
  } finally {
    await db.end();
  }
});

test("flagged staff maps, resolves, commits, reports and exports a reasoned masked workbook", async ({
  page,
}, info) => {
  await page.setViewportSize({
    width: info.project.name === "mobile" ? 390 : 1440,
    height: 1000,
  });
  await login(page, staff);
  await page.goto("/consumers/import");
  await chooseBrand(page);
  await page.getByLabel("ไฟล์สมาชิก", { exact: true }).setInputFiles({
    name: "invented-consumer.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      "\ufeffอีเมล,ชื่อ,โทรศัพท์\na@example.com,สมาชิกทดสอบ ก,0800000010\n,สมาชิกใหม่ ทดสอบ,0800000002\nb@example.com,สมาชิกทดสอบ ก,0800000001\ninvalid,,bad\n",
    ),
  });
  await page.getByLabel("คอลัมน์ชื่อ", { exact: true }).selectOption("1");
  await page.getByLabel("คอลัมน์โทรศัพท์", { exact: true }).selectOption("2");
  await page.getByLabel("คอลัมน์อีเมล", { exact: true }).selectOption("0");
  await page
    .getByRole("button", { name: "ส่งไฟล์และตรวจสอบ", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "ต้องตรวจสอบ 1", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "ยืนยันนำเข้า", exact: true }).click();
  await expect(
    page.getByTestId("consumer-workspace").getByRole("alert"),
  ).toContainText("ตัดสินใจ");
  await page
    .getByLabel("ตัดสินใจแถว 3", { exact: true })
    .selectOption(`merge:${member}`);
  await settle(page);
  await screenshot(
    page,
    "staff-import-review",
    info.project.name === "mobile" ? 390 : 1440,
  );
  await page.getByRole("button", { name: "ยืนยันนำเข้า", exact: true }).click();
  await expect(page.getByTestId("consumer-workspace")).toContainText(
    "ยืนยันนำเข้าแล้ว",
  );
  await page.goto("/consumers/reports");
  await chooseBrand(page);
  const processing = page.getByTestId("consumer-table-งานประมวลผลรายเดือน");
  await expect(processing).toContainText("4");
  await expect(processing).toContainText("1");
  await page.getByRole("tab", { name: "รายชื่อสมาชิก", exact: true }).click();
  await expect(page.getByTestId("consumer-table-รายชื่อสมาชิก")).toContainText(
    "08x-xxx-0001",
  );
  let leaked = false;
  page.on("request", (r) => {
    if (r.url().includes("0800000001") || r.url().includes("a%40example.com"))
      leaked = true;
  });
  await page
    .getByLabel("ค้นหารหัสสมาชิก / โทรศัพท์ / อีเมล", { exact: true })
    .fill("0800000001");
  await page.getByRole("button", { name: "แสดงข้อมูล", exact: true }).click();
  await settle(page);
  expect(leaked).toBe(false);
  expect(page.url().includes("0800000001")).toBe(false);
  await page
    .getByLabel("เหตุผลส่งออก (ไม่ใส่ข้อมูลส่วนบุคคล)", { exact: true })
    .fill("ตรวจรายงานสมาชิกทดสอบ");
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "ส่งออก Excel", exact: true }).click();
  const download = await downloading;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(
    readFileSync((await download.path())!) as unknown as ExcelJS.Buffer,
  );
  expect(wb.worksheets.map((s) => s.name)).toEqual([
    "สรุปตามช่องทาง",
    "แยกตามแคมเปญ",
    "สมาชิกใหม่รายเดือน",
    "รายชื่อสมาชิก",
    "เส้นทางสมาชิก",
  ]);
  expect(wb.getWorksheet("รายชื่อสมาชิก")!.getCell("C6").value).toBe(
    "08x-xxx-0001",
  );
  await page.goto(`/consumers/${member}`);
  await expect(page.getByTestId("consumer-member-detail")).toContainText(
    "08x-xxx-0001",
  );
  await expect(page.getByTestId("consumer-journey")).toContainText("เว็บไซต์");
});

test("unflagged staff has no navigation, no page and no export access", async ({
  page,
}) => {
  await login(page, unflagged);
  await expect(
    page.getByRole("link", { name: "ฐานข้อมูลผู้บริโภค", exact: true }),
  ).toHaveCount(0);
  for (const route of [
    "/consumers",
    "/consumers/import",
    "/consumers/reports",
    `/consumers/${member}`,
  ]) {
    await page.goto(route);
    await expect(page.getByTestId("not-found")).toBeVisible();
  }
  const response = await page.request.post("/api/consumers/export", {
    data: {
      p_customer_id: brand,
      p_from: "2026-01-01",
      p_to: "2026-10-20",
      p_channel: null,
      p_tag_id: null,
      p_reason: "ทดสอบสิทธิ์ส่งออก",
      p_reveal: false,
    },
  });
  expect(response.status()).toBe(403);
});

test("customer reads its brand, reveals with a reason and cannot cross brands or mutate", async ({
  page,
}) => {
  await login(page, customer, true);
  await page.goto("/portal/consumers");
  await expect(
    page.getByRole("button", { name: "เพิ่มสมาชิก", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "นำเข้าไฟล์", exact: true }),
  ).toHaveCount(0);
  await expect(page.getByLabel("แบรนด์", { exact: true })).toHaveCount(0);
  await page.goto(`/portal/consumers/${member}`);
  await expect(page.getByTestId("consumer-member-detail")).toContainText(
    "08x-xxx-0001",
  );
  await page
    .getByLabel("เหตุผลที่ต้องใช้ข้อมูล", { exact: false })
    .fill("ตรวจข้อมูลสมาชิกทดสอบ");
  await page
    .getByRole("button", { name: "แสดงข้อมูลเต็ม", exact: true })
    .click();
  await expect(page.getByTestId("consumer-member-detail")).toContainText(
    "0800000001",
  );
  await expect(
    page.getByRole("button", { name: "แก้ไขสมาชิก", exact: true }),
  ).toHaveCount(0);
  await page.goto(`/portal/consumers/${foreignMember}`);
  await expect(page.getByTestId("not-found")).toBeVisible();
  const response = await page.request.post("/api/consumers/export", {
    data: {
      p_customer_id: foreign,
      p_from: "2026-01-01",
      p_to: "2026-10-20",
      p_channel: null,
      p_tag_id: null,
      p_reason: "ทดสอบสิทธิ์แบรนด์",
      p_reveal: false,
    },
  });
  expect(response.status()).toBe(403);
});

test("approved screens at desktop 1440 and mobile 390", async ({
  page,
  browser,
}, info) => {
  const width = info.project.name === "mobile" ? 390 : 1440;
  await page.setViewportSize({ width, height: 1000 });
  await login(page, staff);
  for (const [route, label] of [
    ["/consumers", "overview"],
    ["/consumers/import", "import"],
    ["/consumers/tags", "campaigns"],
    ["/consumers/duplicates", "duplicates"],
    ["/consumers/reports", "reports"],
    ["/consumers/logs", "access-log"],
  ]) {
    await page.goto(route!);
    await settle(page);
    if (label === "duplicates")
      await page
        .getByRole("button", { name: "ค้นหารายการซ้ำ", exact: true })
        .click();
    if (label === "access-log")
      await page
        .getByRole("button", { name: "โหลดบันทึก", exact: true })
        .click();
    await settle(page);
    await screenshot(page, `staff-${label}`, width);
    if (label === "overview") {
      await page
        .getByRole("tab", { name: "รายชื่อสมาชิก", exact: true })
        .click();
      const first = page
        .getByTestId("consumer-table-รายชื่อสมาชิก")
        .getByRole("button")
        .first();
      await first.click();
      await settle(page);
      await screenshot(page, "staff-members", width);
      await page
        .getByRole("button", { name: "เพิ่มสมาชิก", exact: true })
        .click();
      await screenshot(page, "staff-key-in", width);
      const detailLink = page.getByRole("link", {
        name: "รายละเอียด / แสดงข้อมูลเต็ม",
        exact: true,
      });
      await detailLink.click();
      await screenshot(page, "staff-member-detail", width);
    }
  }
  const portal = await browser.newContext({
    storageState: storageStatePath("CUSTOMER_BRAND"),
    viewport: { width, height: 1000 },
  });
  try {
    const p = await portal.newPage();
    await p.goto("http://localhost:3000/portal/consumers");
    await settle(p);
    await screenshot(p, "portal-overview", width);
    await p.getByRole("tab", { name: "รายชื่อสมาชิก", exact: true }).click();
    await p
      .getByTestId("consumer-table-รายชื่อสมาชิก")
      .getByRole("button")
      .first()
      .click();
    await settle(p);
    await screenshot(p, "portal-members", width);
    await p
      .getByRole("link", { name: "รายละเอียด / แสดงข้อมูลเต็ม", exact: true })
      .click();
    await screenshot(p, "portal-member-detail", width);
  } finally {
    await portal.close();
  }
});
