import { expect, test } from "@playwright/test";

import { adminApi, fillLogin, setAdminMfaRequired } from "./helpers";

test.use({ storageState: { cookies: [], origins: [] } });

// Admin MFA is optional behind the switch app_settings.admin_mfa_required, OFF by default (owner
// decision 2026-10-13). The user is removed by global teardown (e2e-...@seed.example.com).
let previousSwitch = false;
test.beforeAll(async () => {
  previousSwitch = await setAdminMfaRequired(false);
});
test.afterAll(async () => {
  await setAdminMfaRequired(previousSwitch);
});

test("with the switch off a new admin signs in with the password only and cannot switch it on without MFA", async ({
  page,
}, testInfo) => {
  const email = `e2e-nomfa-${testInfo.project.name.slice(0, 3)}${Date.now()}@seed.example.com`;
  const tempPassword = "Temp-nomfa-pass-1!";
  const { error } = await adminApi().auth.admin.createUser({
    email,
    password: tempPassword,
    email_confirm: true,
    app_metadata: { role: "admin", full_name: "แอดมินทดสอบไม่มี MFA" },
  });
  expect(error).toBeNull();

  await fillLogin(page, email, tempPassword);
  await expect(page).toHaveURL(/\/account\/password$/);
  const newPassword = "A-brand-new-password-9";
  await page.getByLabel("รหัสผ่านปัจจุบัน").fill(tempPassword);
  await page.getByLabel("รหัสผ่านใหม่", { exact: true }).fill(newPassword);
  await page.getByLabel("ยืนยันรหัสผ่านใหม่").fill(newPassword);
  await page.getByRole("button", { name: "เปลี่ยนรหัสผ่าน" }).click();

  // No code, no enrolment: straight to the dashboard, and the admin pages open.
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.goto("/admin/users");
  await expect(
    page.getByRole("heading", { name: "ผู้ใช้", exact: true }),
  ).toBeVisible();

  // Turning the switch on needs a verified factor of this admin: a Thai error and a link to enrol.
  await page.goto("/admin/settings");
  const form = page.getByTestId("admin-mfa-form");
  await expect(form).toBeVisible();
  const box = form.getByLabel("บังคับแอดมินยืนยันตัวตน 2 ขั้นตอน (MFA)");
  await expect(box).not.toBeChecked();
  await box.check();
  await form.getByRole("button", { name: "บันทึกความปลอดภัย" }).click();
  await expect(form.getByRole("alert")).toContainText("เปิดบังคับ MFA ไม่ได้");
  await expect(
    form.getByRole("link", { name: "ไปตั้งค่า MFA ของบัญชีนี้" }),
  ).toHaveAttribute("href", "/mfa/enroll");

  // Nothing changed and the admin is still in.
  await page.goto("/admin/users");
  await expect(
    page.getByRole("heading", { name: "ผู้ใช้", exact: true }),
  ).toBeVisible();
});
