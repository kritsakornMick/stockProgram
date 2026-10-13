import { expect, test } from "@playwright/test";

import { adminApi, fillLogin, setAdminMfaRequired, totpCode } from "./helpers";

test.use({ storageState: { cookies: [], origins: [] } });

// Admin MFA is optional behind a switch that is OFF by default (owner decision 2026-10-13). This
// flow is the switch-ON behaviour, so the test turns it on and puts the old value back.
let previousSwitch = false;
test.beforeAll(async () => {
  previousSwitch = await setAdminMfaRequired(true);
});
test.afterAll(async () => {
  await setAdminMfaRequired(previousSwitch);
});

// A brand-new admin: temporary password -> forced password change -> forced MFA enrolment
// (QR + secret, then a 6-digit code) -> dashboard. The user is removed by global teardown.
test("a new admin changes the password, enrols an authenticator app and reaches the dashboard", async ({
  page,
}, testInfo) => {
  const email = `e2e-enroll-${testInfo.project.name.slice(0, 3)}${Date.now()}@seed.example.com`;
  const tempPassword = "Temp-enrol-pass-1!";
  const { error } = await adminApi().auth.admin.createUser({
    email,
    password: tempPassword,
    email_confirm: true,
    app_metadata: { role: "admin", full_name: "แอดมินทดสอบ MFA" },
  });
  expect(error).toBeNull();

  await fillLogin(page, email, tempPassword);
  await expect(page).toHaveURL(/\/account\/password$/);

  const newPassword = "A-brand-new-password-9";
  await page.getByLabel("รหัสผ่านปัจจุบัน").fill(tempPassword);
  await page.getByLabel("รหัสผ่านใหม่", { exact: true }).fill(newPassword);
  await page.getByLabel("ยืนยันรหัสผ่านใหม่").fill(newPassword);
  await page.getByRole("button", { name: "เปลี่ยนรหัสผ่าน" }).click();

  // Next step: MFA enrolment (an admin cannot use the app without it).
  await expect(page).toHaveURL(/\/mfa\/enroll$/);
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/mfa\/enroll$/);

  await page.getByRole("button", { name: "เริ่มตั้งค่า" }).click();
  await expect(
    page.getByAltText("QR code สำหรับแอป Authenticator"),
  ).toBeVisible();
  const secret = (await page.getByTestId("mfa-secret").textContent()) ?? "";
  expect(secret).toMatch(/^[A-Z2-7]{16,}$/);

  // A wrong code is refused, the right one is accepted.
  await page.getByLabel("รหัส 6 หลัก").fill("000000");
  await page.getByRole("button", { name: "ยืนยันและเข้าใช้งาน" }).click();
  await expect(page.getByText("รหัสไม่ถูกต้องหรือหมดอายุ")).toBeVisible();

  await page.getByLabel("รหัส 6 หลัก").fill(totpCode(secret));
  await page.getByRole("button", { name: "ยืนยันและเข้าใช้งาน" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByRole("heading", { name: "แดชบอร์ด" })).toBeVisible();

  // Admin pages now work (aal2).
  await page.goto("/admin/users");
  await expect(
    page.getByRole("heading", { name: "ผู้ใช้", exact: true }),
  ).toBeVisible();
});
