import { expect, test } from "@playwright/test";

import { storageStatePath } from "./auth-state";
import {
  adminTotpSecret,
  credentials,
  fillLogin,
  setAdminMfaRequired,
  submitTotp,
} from "./helpers";

test.describe("signing in", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("a wrong password shows one generic message", async ({ page }) => {
    const { email } = credentials("STAFF");
    await fillLogin(page, email, "definitely-not-the-password");
    await expect(page.getByText("อีเมลหรือรหัสผ่านไม่ถูกต้อง")).toBeVisible();

    // An unknown email gets exactly the same message: nothing reveals whether it exists.
    await fillLogin(page, "nobody@seed.example.com", "whatever-password");
    await expect(page.getByText("อีเมลหรือรหัสผ่านไม่ถูกต้อง")).toBeVisible();
  });

  test("empty fields show field errors in Thai", async ({ page }) => {
    await page.goto("/login");
    await page.getByRole("button", { name: "เข้าสู่ระบบ" }).click();
    await expect(page.getByText("กรุณากรอกอีเมล")).toBeVisible();
    await expect(page.getByText("กรุณากรอกรหัสผ่าน")).toBeVisible();
  });

  test("staff land on the dashboard and customers on the portal", async ({
    page,
  }, testInfo) => {
    const staff = credentials("STAFF");
    await fillLogin(page, staff.email, staff.password);
    await expect(page).toHaveURL(/\/dashboard$/);

    // On a phone the sign-out button lives in the bottom "เมนู" panel.
    if (testInfo.project.name === "mobile") {
      await page.getByRole("button", { name: "เมนู", exact: true }).click();
    }
    await page
      .getByRole("button", { name: "ออกจากระบบ" })
      .locator("visible=true")
      .click();
    await expect(page).toHaveURL(/\/login$/);

    const customer = credentials("CUSTOMER_A");
    await fillLogin(page, customer.email, customer.password);
    await expect(page).toHaveURL(/\/portal$/);
  });

  // Admin MFA is optional behind a switch that is OFF by default (owner decision 2026-10-13).
  // The seed admin owns a verified factor, so it is asked for the code either way; the switch is
  // turned on here so the test keeps describing the strict (switch ON) behaviour.
  test.describe("with the admin MFA switch on", () => {
    let previousSwitch = false;
    test.beforeAll(async () => {
      previousSwitch = await setAdminMfaRequired(true);
    });
    test.afterAll(async () => {
      await setAdminMfaRequired(previousSwitch);
    });

    test("an admin must pass the TOTP step before reaching the app", async ({
      page,
    }, testInfo) => {
      const admin = credentials("ADMIN");
      await fillLogin(page, admin.email, admin.password);
      await expect(page).toHaveURL(/\/mfa\/verify$/);

      // At aal1 the staff pages bounce back to the verification step.
      await page.goto("/dashboard");
      await expect(page).toHaveURL(/\/mfa\/verify$/);

      // A wrong code is refused.
      await page.getByLabel("รหัส 6 หลัก").fill("000000");
      await page.getByRole("button", { name: "ยืนยัน" }).click();
      await expect(page.getByText("รหัสไม่ถูกต้องหรือหมดอายุ")).toBeVisible();

      // Previous / next 30-second window, so this never reuses the code global setup submitted.
      const offset = testInfo.project.name === "mobile" ? 1 : -1;
      await submitTotp(page, adminTotpSecret(), offset);
      await expect(page).toHaveURL(/\/dashboard$/);
    });
  });
});

test.describe("role boundaries", () => {
  test.describe("staff", () => {
    test.use({ storageState: storageStatePath("STAFF") });

    test("cannot open admin pages", async ({ page }) => {
      await page.goto("/admin/users");
      await expect(page).toHaveURL(/\/dashboard$/);
      await expect(
        page.getByRole("heading", { name: "แดชบอร์ด" }),
      ).toBeVisible();
    });

    test("cannot open the customer portal", async ({ page }) => {
      await page.goto("/portal");
      await expect(page).toHaveURL(/\/dashboard$/);
    });
  });

  test.describe("customer A", () => {
    test.use({ storageState: storageStatePath("CUSTOMER_A") });

    test("sees only their own data and is kept out of the staff area", async ({
      page,
    }) => {
      await page.goto("/portal");
      // SHOP-A's portal shows its own products (seed:dev gives it stock for its demo orders), never
      // another merchant's rows.
      await expect(page.getByTestId("portal")).toBeVisible();
      await expect(page.getByText("A-001").first()).toBeVisible();
      await expect(page.getByText("B-001")).toHaveCount(0);
      await expect(page.getByText("90010001")).toHaveCount(0);

      await page.goto("/products");
      await expect(page).toHaveURL(/\/portal$/);
      await page.goto("/admin/customers");
      await expect(page).toHaveURL(/\/portal$/);
    });
  });

  test.describe("customer B", () => {
    test.use({ storageState: storageStatePath("CUSTOMER_B") });

    test("sees its own portal, not SHOP-A", async ({ page }) => {
      await page.goto("/portal");
      await expect(page.getByTestId("portal")).toBeVisible();
      await expect(page.getByText("A-001")).toHaveCount(0);
    });
  });
});
