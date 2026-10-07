import { expect, test } from "@playwright/test";

// These run signed out.
test.use({ storageState: { cookies: [], origins: [] } });

test("the database connection works", async ({ request }) => {
  const response = await request.get("/api/health");
  expect(response.ok()).toBe(true);
  expect(await response.json()).toEqual({ ok: true });
});

test("a signed-out visitor is sent from / to the login page with the brand", async ({
  page,
}) => {
  const response = await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
  expect(response?.headers()["x-frame-options"]).toBe("DENY");

  await expect(
    page.getByRole("heading", { name: "เข้าสู่ระบบ" }),
  ).toBeVisible();
  await expect(page.getByText("Pinnacle Express").first()).toBeVisible();
  await expect(page.getByText("ระบบคลังสินค้า", { exact: true })).toBeVisible();
});

test("security headers are set on every response", async ({ request }) => {
  const response = await request.get("/login");
  const headers = response.headers();

  expect(headers["x-content-type-options"]).toBe("nosniff");
  expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  expect(headers["permissions-policy"]).toBe(
    "camera=(self), microphone=(), geolocation=()",
  );
  expect(headers["x-powered-by"]).toBeUndefined();
});

test("protected pages redirect a signed-out visitor to the login page", async ({
  page,
}) => {
  for (const path of ["/dashboard", "/products", "/admin/users", "/portal"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/login$/);
  }
});
