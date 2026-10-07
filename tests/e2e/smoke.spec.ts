import { expect, test } from "@playwright/test";

test("home page shows the brand and a working database connection", async ({
  page,
}) => {
  const response = await page.goto("/");

  expect(response?.headers()["x-frame-options"]).toBe("DENY");

  await expect(
    page.getByRole("heading", { name: "Pinnacle Express" }),
  ).toBeVisible();
  await expect(page.getByText("ระบบคลังสินค้า", { exact: true })).toBeVisible();
  await expect(page.getByText("เชื่อมต่อฐานข้อมูลสำเร็จ")).toBeVisible();
});

test("security headers are set on every response", async ({ request }) => {
  const response = await request.get("/");
  const headers = response.headers();

  expect(headers["x-content-type-options"]).toBe("nosniff");
  expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  expect(headers["permissions-policy"]).toBe(
    "camera=(self), microphone=(), geolocation=()",
  );
  expect(headers["x-powered-by"]).toBeUndefined();
});
