import { expect, test } from "@playwright/test";

import { storageStatePath } from "./auth-state";
import { adminApi, fillLogin } from "./helpers";

test.use({ storageState: storageStatePath("ADMIN") });

// Everything the tests create is named E2E-... / e2e-...@seed.example.com and removed by teardown.
const stamp = (project: string) => `${project.slice(0, 3)}${Date.now()}`;

test("admin creates a customer user, who must change the temporary password, then sees only their products; deactivation blocks login", async ({
  page,
  browser,
}, testInfo) => {
  const email = `e2e-${stamp(testInfo.project.name)}@seed.example.com`;

  await page.goto("/admin/users/new");
  await page.getByLabel("อีเมล").fill(email);
  await page.getByLabel("ชื่อ-นามสกุล").fill("ผู้ใช้ทดสอบ E2E");
  await page.getByLabel("บทบาท").selectOption("customer");
  // The customer field is required for the customer role.
  await page.getByRole("button", { name: "สร้างผู้ใช้" }).click();
  await expect(page.getByText("กรุณาเลือกเจ้าของสินค้า")).toBeVisible();
  const options = await page
    .getByLabel("เจ้าของสินค้า")
    .locator("option")
    .allTextContents();
  await page.getByLabel("เจ้าของสินค้า").selectOption({
    label: options.find((text) => text.startsWith("SHOP-A")) as string,
  });
  await page.getByRole("button", { name: "สร้างผู้ใช้" }).click();

  // The temporary password is shown once.
  const secret = page.getByTestId("one-time-secret");
  await expect(secret).toBeVisible();
  await expect(page.getByText("ระบบจะไม่แสดงอีก")).toBeVisible();
  const tempPassword = (await secret.textContent()) ?? "";
  expect(tempPassword).toHaveLength(16);

  // The new user signs in (separate browser context), is forced to change the password,
  // then lands on the portal with only SHOP-A products.
  const userContext = await browser.newContext({
    storageState: { cookies: [], origins: [] },
  });
  const userPage = await userContext.newPage();
  await fillLogin(userPage, email, tempPassword);
  await expect(userPage).toHaveURL(/\/account\/password$/, { timeout: 30_000 });
  await userPage.goto("/portal");
  await expect(userPage).toHaveURL(/\/account\/password$/);

  await userPage.getByLabel("รหัสผ่านปัจจุบัน").fill(tempPassword);
  await userPage.getByLabel("รหัสผ่านใหม่", { exact: true }).fill("short");
  await userPage.getByLabel("ยืนยันรหัสผ่านใหม่").fill("short");
  await userPage.getByRole("button", { name: "เปลี่ยนรหัสผ่าน" }).click();
  await expect(
    userPage.getByText("อย่างน้อย 10 ตัวอักษร").first(),
  ).toBeVisible();
  await expect(
    userPage.getByText("รหัสผ่านใหม่ต้องยาวอย่างน้อย 10 ตัวอักษร"),
  ).toBeVisible();

  await userPage.getByLabel("รหัสผ่านใหม่", { exact: true }).fill(tempPassword);
  await userPage.getByLabel("ยืนยันรหัสผ่านใหม่").fill(tempPassword);
  await userPage.getByRole("button", { name: "เปลี่ยนรหัสผ่าน" }).click();
  await expect(
    userPage.getByText("รหัสผ่านใหม่ต้องไม่ซ้ำกับรหัสผ่านเดิม"),
  ).toBeVisible();

  const newPassword = `${tempPassword}-changed`;
  await userPage.getByLabel("รหัสผ่านใหม่", { exact: true }).fill(newPassword);
  await userPage.getByLabel("ยืนยันรหัสผ่านใหม่").fill(newPassword);
  await userPage.getByRole("button", { name: "เปลี่ยนรหัสผ่าน" }).click();
  await expect(userPage).toHaveURL(/\/portal$/, { timeout: 30_000 });
  // The portal dashboard opens, with nothing of the other merchants.
  await expect(userPage.getByTestId("portal")).toBeVisible();
  await expect(userPage.getByText("90010001")).toHaveCount(0);
  await expect(userPage.getByText("B-001")).toHaveCount(0);
  // Park the user on a page that does not refresh itself. An open portal page re-reads its data
  // when the user changes and ends the session on its own (to the same login message), which
  // would sign the user out before the "next page load" below and make this check a race.
  await userPage.goto("/account/password");
  await expect(userPage.getByLabel("รหัสผ่านปัจจุบัน")).toBeVisible();

  // The admin deactivates the user (confirm dialog), and that user can no longer log in.
  await page.goto("/admin/users");
  await page.getByText(email).first().click({ trial: true });
  const row = page.locator("tr", { hasText: email });
  await row.getByRole("link", { name: "แก้ไข" }).click();
  await expect(page).toHaveURL(/\/admin\/users\/[0-9a-f-]{36}$/);
  const userId = page.url().split("/").pop() as string;
  await page.getByRole("button", { name: "ปิดใช้งานผู้ใช้" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "ปิดใช้งาน" })
    .click();
  await expect(
    page.getByRole("button", { name: "เปิดใช้งานผู้ใช้" }),
  ).toBeVisible();

  // MAJOR-1: both admin actions (create, deactivate) are in the audit log with the acting admin.
  const { data: audit, error: auditError } = await adminApi()
    .from("audit_log")
    .select("new_data, actor_id")
    .eq("action", "ADMIN_ACTION")
    .eq("record_id", userId);
  expect(auditError).toBeNull();
  const actions = (audit ?? []).map(
    (row) => (row.new_data as { action: string }).action,
  );
  expect(actions).toEqual(
    expect.arrayContaining(["USER_CREATED", "USER_DEACTIVATED"]),
  );
  for (const row of audit ?? []) expect(row.actor_id).not.toBeNull();

  // Phase 3 review MINOR-1: a page of the deactivated user ends the session instead of showing
  // an error.
  await userPage.goto("/portal");
  await expect(userPage).toHaveURL(/\/login\?error=no-access/, {
    timeout: 30_000,
  });

  const blockedContext = await browser.newContext({
    storageState: { cookies: [], origins: [] },
  });
  const blockedPage = await blockedContext.newPage();
  await fillLogin(blockedPage, email, newPassword);
  await expect(
    blockedPage.getByText("บัญชีนี้ไม่มีสิทธิ์เข้าใช้งาน"),
  ).toBeVisible();
  await expect(blockedPage).toHaveURL(/\/login$/);

  await userContext.close();
  await blockedContext.close();
});

test("admin cannot deactivate or demote themselves", async ({ page }) => {
  await page.goto("/admin/users");
  // The exact address: "demo-admin@seed.example.com" and others contain it as a substring.
  const adminRow = page.locator("tr").filter({
    has: page.getByText("admin@seed.example.com", { exact: true }),
  });
  await adminRow.getByRole("link", { name: "แก้ไข" }).click();
  await expect(
    page.getByText("คุณไม่สามารถปิดใช้งานหรือลดสิทธิ์ของตัวเองได้"),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "ปิดใช้งานผู้ใช้" }),
  ).toHaveCount(0);

  // Changing the own role is refused by the server.
  await page.getByLabel("บทบาท").selectOption("staff");
  await page.getByRole("button", { name: "บันทึก" }).click();
  await expect(
    page.getByText("ไม่สามารถปิดการใช้งานหรือลดสิทธิ์ของตัวเองได้"),
  ).toBeVisible();
});

test("admin manages customers and their defaults", async ({
  page,
}, testInfo) => {
  const code = `E2E-C${stamp(testInfo.project.name)}`
    .slice(0, 20)
    .toUpperCase();

  await page.goto("/admin/customers/new");
  await page.getByRole("button", { name: "สร้างเจ้าของสินค้า" }).click();
  await expect(
    page.getByText("รหัสต้องเป็นตัวอักษรอังกฤษพิมพ์ใหญ่"),
  ).toBeVisible();

  await page.getByLabel("รหัสเจ้าของสินค้า").fill(code);
  await page.locator("#name").fill("ลูกค้าทดสอบ E2E");
  await page.getByLabel("ติดตามวันหมดอายุ (BBD)").check();
  await page.getByRole("button", { name: "สร้างเจ้าของสินค้า" }).click();
  await expect(
    page.getByText("ต้องเปิดการติดตามล็อตก่อน").first(),
  ).toBeVisible();

  await page.getByLabel("ติดตามล็อต", { exact: true }).check();
  await page
    .getByLabel("ติดตามเลขประจำเครื่อง (Serial) ทุกชิ้น")
    .selectOption("no");
  await page.getByRole("button", { name: "สร้างเจ้าของสินค้า" }).click();
  await expect(page).toHaveURL(/\/admin\/customers\/[0-9a-f-]{36}$/);
  await expect(page.locator("#code-readonly")).toHaveValue(code);

  await page.goto("/admin/customers");
  const row = page.locator("tr", { hasText: code });
  await expect(row).toContainText("ล็อต · BBD");

  // Duplicate code
  await page.goto("/admin/customers/new");
  await page.getByLabel("รหัสเจ้าของสินค้า").fill(code);
  await page.locator("#name").fill("ซ้ำ");
  await page.getByRole("button", { name: "สร้างเจ้าของสินค้า" }).click();
  await expect(page.getByText("รหัสนี้ถูกใช้แล้ว")).toBeVisible();
});

test("admin creates a warehouse and adds locations in bulk with a preview", async ({
  page,
}, testInfo) => {
  const code = `E2E-W${stamp(testInfo.project.name)}`
    .slice(0, 20)
    .toUpperCase();

  await page.goto("/admin/warehouses/new");
  await page.getByLabel("รหัสคลัง").fill(code);
  await page.getByLabel("ชื่อคลัง").fill("คลังทดสอบ E2E");
  await page.getByRole("button", { name: "สร้างคลัง" }).click();
  await expect(page).toHaveURL(/\/admin\/warehouses\/[0-9a-f-]{36}$/);

  // RECEIVING and DAMAGED are created automatically.
  await expect(page.getByRole("cell", { name: "RECEIVING" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "DAMAGED" })).toBeVisible();

  // Bulk range: A, rows 1-2, levels 1-3 = 6 locations; the preview shows the count first.
  await page.getByLabel("โซน").fill("A");
  await page.getByLabel("แถวเริ่มต้น").fill("1");
  await page.getByLabel("แถวสิ้นสุด").fill("2");
  await page.getByLabel("ชั้นเริ่มต้น").fill("1");
  await page.getByLabel("ชั้นสิ้นสุด").fill("3");
  await expect(page.getByTestId("bulk-preview")).toHaveText(
    "จะสร้าง 6 ตำแหน่ง",
  );

  await page.getByLabel("แถวสิ้นสุด").fill("41");
  await page.getByLabel("ชั้นสิ้นสุด").fill("50");
  await expect(page.getByTestId("bulk-preview")).toContainText(
    "เกินที่สร้างได้ครั้งละ 2,000",
  );
  await expect(
    page.getByRole("button", { name: "สร้างตำแหน่งทั้งหมด" }),
  ).toBeDisabled();

  await page.getByLabel("แถวสิ้นสุด").fill("2");
  await page.getByLabel("ชั้นสิ้นสุด").fill("3");
  await page.getByRole("button", { name: "สร้างตำแหน่งทั้งหมด" }).click();
  await expect(page.getByRole("cell", { name: "A-02-03" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "A-01-01" })).toBeVisible();

  // Running the same range again skips what exists.
  await page.getByRole("button", { name: "สร้างตำแหน่งทั้งหมด" }).click();
  await expect(page.getByText("ข้าม 6 ตำแหน่งที่มีอยู่แล้ว")).toBeVisible();

  // The location label page shows QR codes.
  await page.getByRole("link", { name: "พิมพ์ฉลากตำแหน่งทั้งคลัง" }).click();
  await expect(page).toHaveURL(/\/labels\/locations\?warehouse=/);
  await expect(page.getByTestId("label-count")).toHaveText(/8 ดวง/);
  await expect(page.getByTestId("qr-svg").first().locator("svg")).toBeVisible();
});

test("admin changes a setting and it is saved", async ({ page }) => {
  await page.goto("/admin/settings");
  const field = page.getByLabel("จำนวนปรับสต็อกที่ต้องให้แอดมินอนุมัติ");
  const original = await field.inputValue();
  await field.fill("abc");
  await page.getByRole("button", { name: "บันทึกการตั้งค่า" }).click();
  await expect(
    page.getByText("ต้องเป็นจำนวนเต็มตั้งแต่ 0 ขึ้นไป"),
  ).toBeVisible();

  await field.fill("12");
  await page.getByRole("button", { name: "บันทึกการตั้งค่า" }).click();
  await expect(page.getByText("บันทึกการตั้งค่าเรียบร้อย")).toBeVisible();
  await page.reload();
  await expect(
    page.getByLabel("จำนวนปรับสต็อกที่ต้องให้แอดมินอนุมัติ"),
  ).toHaveValue("12");

  await page.getByLabel("จำนวนปรับสต็อกที่ต้องให้แอดมินอนุมัติ").fill(original);
  await page.getByRole("button", { name: "บันทึกการตั้งค่า" }).click();
  await expect(page.getByText("บันทึกการตั้งค่าเรียบร้อย")).toBeVisible();
});

test("settings show how full the database is against the 500 MB limit", async ({
  page,
}) => {
  await page.goto("/admin/settings");
  const card = page.getByTestId("db-size-card");
  await expect(card).toBeVisible();
  await expect(card.getByTestId("db-size-text")).toContainText(
    /MB จาก 500\.0 MB \(\d+%\)/,
  );
  await expect(card.getByRole("progressbar")).toBeVisible();
});

test("deactivating a customer blocks its portal users, reactivating restores them", async ({
  page,
  browser,
}, testInfo) => {
  const stampValue = `${testInfo.project.name.slice(0, 3)}${Date.now().toString(36)}`;
  const api = adminApi();
  const { data: customer, error: customerError } = await api
    .from("customers")
    .insert({
      code: `E2E-DE-${stampValue.toUpperCase().slice(-8)}`,
      name: "ร้านปิดใช้งาน (E2E)",
    })
    .select("id")
    .single();
  expect(customerError).toBeNull();
  const customerId = (customer as { id: string }).id;

  const email = `e2e-${stampValue}@seed.example.com`;
  const password = `E2e-${stampValue}-pw-1`;
  const created = await api.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    app_metadata: {
      role: "customer",
      customer_id: customerId,
      full_name: "ผู้ใช้ร้านปิดใช้งาน",
    },
  });
  expect(created.error).toBeNull();
  const { error: flagError } = await api
    .from("profiles")
    .update({ must_change_password: false })
    .eq("id", created.data.user?.id ?? "");
  expect(flagError).toBeNull();

  const userContext = await browser.newContext({
    storageState: { cookies: [], origins: [] },
  });
  const userPage = await userContext.newPage();
  await fillLogin(userPage, email, password);
  await expect(userPage).toHaveURL(/\/portal$/, { timeout: 30_000 });
  // Park the user on a page that does not refresh itself. An open portal page re-reads its data
  // when the customer changes and ends the session on its own (to the same login message), which
  // would sign the user out before the "next page load" below and make this check a race.
  await userPage.goto("/account/password");
  await expect(userPage.getByLabel("รหัสผ่านปัจจุบัน")).toBeVisible();

  // The admin deactivates the customer (confirm dialog).
  await page.goto(`/admin/customers/${customerId}`);
  await page.getByRole("button", { name: "ปิดใช้งานเจ้าของสินค้า" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "ปิดใช้งาน" })
    .click();
  await expect(
    page.getByRole("button", { name: "เปิดใช้งานเจ้าของสินค้า" }),
  ).toBeVisible();

  // The user is refused at the next page load.
  await userPage.goto("/portal");
  await expect(userPage).toHaveURL(/\/login\?error=no-access$/);
  await expect(
    userPage.getByText("บัญชีนี้ไม่มีสิทธิ์เข้าใช้งาน"),
  ).toBeVisible();

  // Reactivating the customer restores access.
  await page.getByRole("button", { name: "เปิดใช้งานเจ้าของสินค้า" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "เปิดใช้งาน" })
    .click();
  await expect(
    page.getByRole("button", { name: "ปิดใช้งานเจ้าของสินค้า" }),
  ).toBeVisible();
  await fillLogin(userPage, email, password);
  await expect(userPage).toHaveURL(/\/portal$/, { timeout: 30_000 });

  await userContext.close();
});
