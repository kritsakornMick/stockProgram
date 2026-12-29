import ExcelJS from "exceljs";
import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Page,
} from "@playwright/test";

// One working day of the system, from the first sign-in on. The steps build on each other.
// E2E_ADMIN_PASSWORD: the temporary password printed by `docker compose run --rm admin`.

test.describe.configure({ mode: "serial" });

const ADMIN_PASSWORD = "admin-own-password-1";
const RUN = Date.now().toString(36).toUpperCase().slice(-5);
const MILK = `นมผงทดสอบ ${RUN}`;
const MILK_CODE = `T-MILK-${RUN}`;
const BARCODE = `88${Date.now().toString().slice(-11)}`;
const TOY = `ตุ๊กตาทดสอบ ${RUN}`;

let context: BrowserContext;
let page: Page;
let milkUrl = "";

function day(offset: number): string {
  return new Date(Date.now() + 7 * 3_600_000 + offset * 86_400_000)
    .toISOString()
    .slice(0, 10);
}
const ce = (ymd: string) => ymd.split("-").reverse().join("/");

async function signIn(target: Page, username: string, password: string) {
  await target.goto("/login");
  await target.getByLabel("ชื่อผู้ใช้").fill(username);
  await target.getByLabel("รหัสผ่าน").fill(password);
  await target.getByRole("button", { name: "เข้าสู่ระบบ" }).click();
}

async function choosePassword(target: Page, current: string, next: string) {
  await expect(
    target.getByRole("heading", { name: "ตั้งรหัสผ่านของคุณ" }),
  ).toBeVisible();
  await target.getByLabel("รหัสผ่านปัจจุบัน").fill(current);
  await target.getByLabel("รหัสผ่านใหม่", { exact: true }).fill(next);
  await target.getByLabel("รหัสผ่านใหม่อีกครั้ง").fill(next);
  await target.getByRole("button", { name: "บันทึกรหัสผ่านใหม่" }).click();
  await expect(target.getByRole("heading", { name: "หน้าแรก" })).toBeVisible();
}

test.beforeAll(async ({ browser }: { browser: Browser }) => {
  context = await browser.newContext();
  page = await context.newPage();
});
test.afterAll(() => context.close());

test("the first admin signs in with the temporary password and must choose their own", async () => {
  const temporary = process.env.E2E_ADMIN_PASSWORD ?? "";
  await signIn(page, "admin", "not-the-password");
  await expect(page.locator("p[role=alert]")).toContainText("ไม่ถูกต้อง");
  await signIn(page, "admin", temporary);
  await expect(page).toHaveURL(/\/account$/);
  // No way around it.
  await page.goto("/products");
  await expect(page).toHaveURL(/\/account$/);
  await choosePassword(page, temporary, ADMIN_PASSWORD);
  await expect(page.getByText("Brochure.Leaflet")).toBeVisible();
});

test("a milk product has cartons and packs; a toy has pieces only and gets its own code", async () => {
  await page.goto("/products/new");
  await page.getByLabel("หัวข้อ").selectOption({ index: 1 });
  await page.getByLabel("ชื่อสินค้า").fill(MILK);
  await page.getByLabel("รหัสสินค้า").fill(MILK_CODE);
  await page.getByLabel("บาร์โค้ด").fill(BARCODE);
  await page.getByLabel("1 แพ็ค มีกี่ชิ้น").fill("6");
  await page.getByLabel("1 ลัง มีกี่ชิ้น").fill("24");
  await page.getByLabel("เตือนเมื่อเหลือไม่เกิน").fill("30");
  await expect(page.getByLabel(/เก็บวันหมดอายุ/)).toBeChecked();
  await page
    .locator('input[type="file"]')
    .setInputFiles("public/icons/icon-192.png");
  await expect(page.getByAltText("รูปที่เลือก")).toBeVisible();
  await page.getByRole("button", { name: "เพิ่มสินค้า" }).click();
  await expect(page.getByRole("heading", { name: MILK })).toBeVisible();
  milkUrl = page.url();
  await expect(
    page.getByText("1 ลัง = 24 ชิ้น · 1 แพ็ค = 6 ชิ้น"),
  ).toBeVisible();
  const photo = page.locator('img[src^="/api/photos/"]').first();
  await expect(photo).toBeVisible();
  expect(
    await photo.evaluate((img: HTMLImageElement) => img.naturalWidth),
  ).toBe(192);

  await page.goto("/products/new?category=2");
  await expect(page.getByLabel("1 ลัง มีกี่ชิ้น")).toHaveCount(0);
  await page.getByLabel("ชื่อสินค้า").fill(TOY);
  await page.getByRole("button", { name: "เพิ่มสินค้า" }).click();
  await expect(page.getByRole("heading", { name: TOY })).toBeVisible();
  await expect(page.getByText(/^TOY-\d{4}$/)).toBeVisible();
});

test("a code that is already used is refused with a clear message", async () => {
  await page.goto("/products/new?category=1");
  await page.getByLabel("ชื่อสินค้า").fill("ซ้ำ");
  await page.getByLabel("รหัสสินค้า").fill(MILK_CODE.toLowerCase());
  await page.getByRole("button", { name: "เพิ่มสินค้า" }).click();
  await expect(page.getByText("รหัสสินค้านี้มีอยู่แล้ว")).toBeVisible();
});

test("goods come in by scanning and by choosing from the list, in cartons and in pieces", async () => {
  await page.goto("/receive");
  const scan = page.getByTestId("scan-input");
  await scan.fill(BARCODE);
  await scan.press("Enter");
  const lines = page.getByTestId("line");
  await expect(lines).toHaveCount(1);
  await lines.nth(0).getByLabel("จำนวน").fill("2");
  await expect(lines.nth(0)).toContainText("= 48 ชิ้น");

  await scan.fill(BARCODE);
  await scan.press("Enter");
  await expect(lines).toHaveCount(2);
  await lines.nth(1).getByLabel("จำนวน").fill("3");
  await lines.nth(1).getByLabel("หน่วย").selectOption("pack");
  await lines.nth(1).getByLabel("วันหมดอายุ").fill(day(20));

  await page.getByRole("button", { name: "เลือกจากรายการ" }).click();
  await scan.fill(TOY);
  await page.getByRole("button", { name: new RegExp(TOY) }).click();
  await expect(lines).toHaveCount(3);
  await lines.nth(2).getByLabel("จำนวน").fill("50");

  // The first row has no expiry date yet: nothing is saved.
  await page.getByTestId("save").click();
  await expect(lines.nth(0)).toContainText("ใส่วันหมดอายุ");
  await lines.nth(0).getByLabel("วันหมดอายุ").fill(day(400));
  await page.getByLabel("รับจาก").fill("บริษัท ทดสอบ จำกัด");
  await page.getByTestId("save").click();
  await expect(page.getByTestId("saved")).toContainText("รับเข้าแล้ว 116 ชิ้น");

  await page.goto(milkUrl);
  await expect(page.getByText("2 ลัง 3 แพ็ค")).toBeVisible();
  await expect(page.getByText("= 66 ชิ้น").first()).toBeVisible();
});

test("goods go out earliest expiry first, and never more than there is", async () => {
  await page.goto(`/take-out?product=${milkUrl.split("/").pop()}`);
  const line = page.getByTestId("line");
  await line.getByLabel("จำนวน").fill("3");
  await expect(line).toContainText("ของไม่พอ เบิกได้อีก 66 ชิ้น");
  await line.getByLabel("หน่วย").selectOption("piece");
  await line.getByLabel("จำนวน").fill("20");
  await page.getByLabel("เบิกให้").fill("แผนกทดสอบ");
  await page.getByTestId("save").click();
  await expect(page.getByTestId("saved")).toContainText("เบิกออกแล้ว 20 ชิ้น");

  // 18 pieces of the early date went first, then 2 of the later one.
  await page.getByTestId("saved").getByRole("link").click();
  await expect(
    page.getByRole("row").filter({ hasText: ce(day(20)) }),
  ).toContainText("-3 แพ็ค");
  await expect(
    page.getByRole("row").filter({ hasText: ce(day(400)) }),
  ).toContainText("-2 ชิ้น");
  await expect(page.getByText("แผนกทดสอบ")).toBeVisible();
});

test("an admin corrects a count, with a reason", async () => {
  await page.goto(`${milkUrl}/adjust`);
  await expect(page.getByTestId("count-row")).toContainText(
    "ในระบบมี 1 ลัง 3 แพ็ค 4 ชิ้น",
  );
  await page.getByLabel("ชิ้น", { exact: true }).fill("0");
  await expect(page.getByText("จะลด 4 ชิ้น")).toBeVisible();
  await page.getByRole("button", { name: "บันทึกการปรับยอด" }).click();
  await expect(page.getByText("กรุณาใส่เหตุผลที่ปรับยอด")).toBeVisible();
  await page.getByLabel("เหตุผล").fill("กล่องแตก 4 ชิ้น");
  await page.getByRole("button", { name: "บันทึกการปรับยอด" }).click();
  await expect(page).toHaveURL(milkUrl);
  await expect(page.getByText("= 42 ชิ้น").first()).toBeVisible();
});

test("the lists, the summary and the Excel files agree", async () => {
  await page.goto(`/products?q=${MILK_CODE}`);
  await expect(page.getByRole("row").filter({ hasText: MILK })).toContainText(
    "= 42 ชิ้น",
  );

  await page.goto("/report?category=1");
  const row = page.getByRole("row").filter({ hasText: MILK });
  await expect(row.getByRole("cell").nth(1)).toHaveText("0");
  await expect(row.getByRole("cell").nth(2)).toHaveText("66");
  await expect(row.getByRole("cell").nth(3)).toHaveText("20");
  await expect(row.getByRole("cell").nth(4)).toHaveText("-4");
  await expect(row.getByRole("cell").nth(5)).toContainText("42");

  for (const [path, file] of [
    [`/products?q=${MILK_CODE}`, /^stock_/],
    [`/history?q=${MILK_CODE}`, /^history_/],
    ["/report?category=1", /^report_/],
  ] as const) {
    await page.goto(path);
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByTestId("export-button").click(),
    ]);
    expect(download.suggestedFilename()).toMatch(file);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(await download.path());
    const cells: unknown[] = [];
    workbook.worksheets[0]?.eachRow((excelRow) =>
      excelRow.eachCell((cell) => cells.push(cell.value)),
    );
    expect(cells).toContain(MILK_CODE);
    if (path.startsWith("/products")) expect(cells).toContain(42);
  }
});

async function excelFile(rows: (string | number)[][]) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("สินค้า");
  sheet.addRow([
    "หัวข้อ",
    "รหัสสินค้า",
    "ชื่อสินค้า",
    "จำนวนชิ้นต่อลัง",
    "ยอดเริ่มต้น (ชิ้น)",
    "วันหมดอายุ",
  ]);
  rows.forEach((row) => sheet.addRow(row));
  return {
    name: "products.xlsx",
    mimeType:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: Buffer.from(await workbook.xlsx.writeBuffer()),
  };
}

test("many products come from one Excel file, all or nothing", async () => {
  await page.goto("/products/import");
  const input = page.getByLabel("ไฟล์ Excel หรือ CSV");
  await input.setInputFiles(
    await excelFile([
      ["Welcome Set", `IMP-A-${RUN}`, "กระเป๋า", "", 10, ""],
      ["Welcome Set", `IMP-B-${RUN}`, "กระเป๋าใหญ่", 12, 10, ""],
      ["ไม่มีหัวข้อนี้", "", "อะไรก็ไม่รู้", "", "", ""],
      ["Product Complaints", MILK_CODE, "นม", 24, 24, "31/12/2030"],
    ]),
  );
  await page.getByRole("button", { name: "ตรวจไฟล์" }).click();
  const errors = page.getByTestId("import-errors");
  await expect(errors).toContainText("แถว 3:");
  await expect(errors).toContainText("แถว 4:");
  await expect(errors).toContainText("มีอยู่ในระบบแล้ว");

  await input.setInputFiles(
    await excelFile([
      ["Welcome Set", `IMP-A-${RUN}`, `กระเป๋า ${RUN}`, "", 10, ""],
      ["Brochure.Leaflet", "", `โบรชัวร์ ${RUN}`, "", 500, ""],
      [
        "Product Complaints",
        `IMP-M-${RUN}`,
        `นมน้ำ ${RUN}`,
        24,
        24,
        "31/12/2030",
      ],
      [
        "Product Complaints",
        `IMP-M-${RUN}`,
        `นมน้ำ ${RUN}`,
        24,
        48,
        "31/12/2573",
      ],
      [
        "Product Complaints",
        `IMP-M-${RUN}`,
        `นมน้ำ ${RUN}`,
        24,
        12,
        "30/06/2031",
      ],
    ]),
  );
  await page.getByRole("button", { name: "ตรวจไฟล์" }).click();
  await expect(page.getByTestId("import-ok")).toContainText("3 สินค้า");
  await expect(page.getByTestId("import-ok")).toContainText("594");
  await page.getByRole("button", { name: "บันทึกทั้งหมด" }).click();
  await expect(page.getByRole("status")).toContainText("เพิ่มแล้ว 3 สินค้า");

  await page.goto(`/products?q=IMP-M-${RUN}`);
  await expect(
    page.getByRole("row").filter({ hasText: "นมน้ำ" }),
  ).toContainText("3 ลัง 12 ชิ้น");
});

test("staff do the daily work but cannot correct counts or manage people", async ({
  browser,
}) => {
  const username = `staff-${RUN.toLowerCase()}`;
  await page.goto("/users");
  await page.getByRole("button", { name: "เพิ่มผู้ใช้" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("ชื่อผู้ใช้").fill(username);
  await dialog.getByLabel("ชื่อ-นามสกุล").fill("พนักงาน ทดสอบ");
  await dialog.getByRole("button", { name: "เพิ่มผู้ใช้" }).click();
  const password =
    (await dialog.getByTestId("temporary-password").textContent()) ?? "";
  expect(password).toHaveLength(12);
  await dialog.getByRole("button", { name: "จดแล้ว" }).click();

  const other = await browser.newContext();
  const staff = await other.newPage();
  await signIn(staff, username, password);
  await choosePassword(staff, password, "staff-own-password-1");
  await expect(staff.getByRole("link", { name: "ผู้ใช้งาน" })).toHaveCount(0);
  for (const path of ["/users", "/products/import", `${milkUrl}/adjust`]) {
    await staff.goto(path);
    await expect(staff.getByText("ไม่พบหน้านี้")).toBeVisible();
  }
  await staff.goto(milkUrl);
  await expect(staff.getByTestId("adjust")).toHaveCount(0);
  await staff.goto("/take-out");
  await staff.getByRole("button", { name: "เลือกจากรายการ" }).click();
  await staff.getByTestId("scan-input").fill(TOY);
  await staff.getByRole("button", { name: new RegExp(TOY) }).click();
  await staff.getByTestId("line").getByLabel("จำนวน").fill("5");
  await staff.getByTestId("save").click();
  await expect(staff.getByTestId("saved")).toContainText("เบิกออกแล้ว 5 ชิ้น");

  // Closing the account signs the person out at once.
  await page
    .getByTestId(`user-${username}`)
    .getByRole("button", { name: "แก้ไข" })
    .click();
  await page.getByLabel("เข้าใช้งานได้").uncheck();
  await page.getByRole("button", { name: "บันทึก", exact: true }).click();
  await expect(page.getByTestId(`user-${username}`)).toContainText("ปิดใช้งาน");
  await staff.goto("/products");
  await expect(staff).toHaveURL(/\/login$/);
  await other.close();
});

test("five wrong passwords lock the account for a while; signing out ends the session", async ({
  browser,
}) => {
  const username = `lock-${RUN.toLowerCase()}`;
  await page.goto("/users");
  await page.getByRole("button", { name: "เพิ่มผู้ใช้" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("ชื่อผู้ใช้").fill(username);
  await dialog.getByLabel("ชื่อ-นามสกุล").fill("ทดสอบ ล็อก");
  await dialog.getByRole("button", { name: "เพิ่มผู้ใช้" }).click();
  const password =
    (await dialog.getByTestId("temporary-password").textContent()) ?? "";
  const other = await browser.newContext();
  const guest = await other.newPage();
  for (let attempt = 0; attempt < 5; attempt++) {
    await signIn(guest, username, `wrong-${attempt}`);
    await expect(guest.locator("p[role=alert]")).toContainText("ไม่ถูกต้อง");
  }
  await signIn(guest, username, password);
  await expect(guest.locator("p[role=alert]")).toContainText("รอ 5 นาที");
  await other.close();

  const cookies = await context.cookies();
  await page.goto("/");
  await page.getByRole("button", { name: "ออกจากระบบ" }).click();
  await expect(page).toHaveURL(/\/login$/);
  // The old cookie is worth nothing any more.
  await context.addCookies(cookies);
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
});
