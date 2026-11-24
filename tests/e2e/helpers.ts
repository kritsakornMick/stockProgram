import { createClient } from "@supabase/supabase-js";
import type { Page } from "@playwright/test";
import * as OTPAuth from "otpauth";

import { setAppSetting } from "../../scripts/lib/app-settings";
import { connectDb } from "../../scripts/lib/db";
import { readTestEnv } from "../../scripts/lib/env-file";

// Credentials of the users created by `npm run seed:dev` (in .env.test.local, never printed).
export type SeedRole =
  "ADMIN" | "STAFF" | "CUSTOMER_A" | "CUSTOMER_B" | "CUSTOMER_BRAND";

export function credentials(role: SeedRole): {
  email: string;
  password: string;
} {
  const env = readTestEnv();
  const email = env[`E2E_${role}_EMAIL`];
  const password = env[`E2E_${role}_PASSWORD`];
  if (!email || !password) {
    throw new Error("Missing test credentials: run `npm run seed:dev` first.");
  }
  return { email, password };
}

// windowOffset 1 gives the code of the next 30-second window (Supabase accepts one window of
// clock skew). Parallel Playwright projects use different offsets so two logins in the same
// moment never submit the same code.
export function totpCode(secret: string, windowOffset = 0): string {
  return new OTPAuth.TOTP({
    secret: OTPAuth.Secret.fromBase32(secret),
    algorithm: "SHA1",
    digits: 6,
    period: 30,
  }).generate({ timestamp: Date.now() + windowOffset * 30_000 });
}

export function adminTotpSecret(): string {
  const secret = readTestEnv().E2E_ADMIN_TOTP_SECRET;
  if (!secret)
    throw new Error("Missing E2E_ADMIN_TOTP_SECRET: run `npm run seed:dev`.");
  return secret;
}

export async function fillLogin(page: Page, email: string, password: string) {
  await page.goto("/login");
  // Wait for hydration: a click before it would submit an empty form.
  await page.waitForLoadState("networkidle");
  await page.getByLabel("อีเมล").fill(email);
  await page.getByLabel("รหัสผ่าน").fill(password);
  await page.getByRole("button", { name: "เข้าสู่ระบบ" }).click();
}

// Signs in as a seed user. The admin also passes the TOTP step.
export async function loginAs(page: Page, role: SeedRole, windowOffset = 0) {
  const { email, password } = credentials(role);
  await fillLogin(page, email, password);
  if (role === "ADMIN") {
    await page.waitForURL("**/mfa/verify", { timeout: 90_000 });
    await submitTotp(page, adminTotpSecret(), windowOffset);
  }
  await page.waitForURL(
    role.startsWith("CUSTOMER") ? "**/portal" : "**/dashboard",
    { timeout: 90_000 },
  );
}

export async function submitTotp(page: Page, secret: string, windowOffset = 0) {
  await page.getByLabel("รหัส 6 หลัก").fill(totpCode(secret, windowOffset));
  await page.getByRole("button", { name: "ยืนยัน" }).click();
}

// Sets the switch app_settings.admin_mfa_required (owner decision 2026-10-13) and returns the value
// it had, so a test can restore it. The secret-key client has no user id, which is how the
// database lets a script flip the switch without a factor. Dev project only (guarded by globalSetup).
export async function setAdminMfaRequired(on: boolean): Promise<boolean> {
  const api = adminApi();
  const { data, error: readError } = await api
    .from("app_settings")
    .select("value")
    .eq("key", "admin_mfa_required")
    .maybeSingle();
  if (readError) throw new Error("Cannot read admin_mfa_required");
  const { error } = await api
    .from("app_settings")
    .update({ value: on })
    .eq("key", "admin_mfa_required");
  if (error) throw new Error("Cannot set admin_mfa_required");
  return data?.value !== false;
}

// Sets a feature switch of app_settings (feature_serials, feature_invoice_receiving, ...) and
// returns the value it had, so a spec can put it back, like setAdminMfaRequired above:
//   test.beforeAll(async () => { previous = await setFeatureSwitch("feature_serials", true); });
//   test.afterAll(async () => { await setFeatureSwitch("feature_serials", previous); });
// Serial numbers are OFF in the dev database (owner decision 2026-10-13), so every spec that needs
// them switches them on BEFORE it creates its fixtures (a product cannot track serials while the
// switch is off). Putting a switch back is never refused because of stock the spec created, and
// the name of the last editor is kept (see scripts/lib/app-settings.ts). Dev project only (guarded
// by globalSetup).
export async function setFeatureSwitch(
  key: string,
  on: boolean,
): Promise<boolean> {
  const db = await connectDb();
  try {
    const previous = await setAppSetting(db, key, on);
    return previous !== false;
  } finally {
    await db.end();
  }
}

// Admin API client for fixtures that tests create and remove themselves (dev project only,
// guarded by globalSetup). Never used for assertions about what a user may see.
export function adminApi() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
    process.env.SUPABASE_SECRET_KEY ?? "",
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
}

// Opens the "เพิ่มเติม" block of a form (optional fields are collapsed there). Safe to call when
// it is already open.
export async function openMoreFields(page: Page) {
  const more = page.getByTestId("more-fields");
  if ((await more.getAttribute("open")) === null) {
    await more.locator("summary").click();
  }
}

// Today's date in Bangkok (YYYY-MM-DD). The reports cut days in Asia/Bangkok, so a spec that asks
// for "up to today" must not use the UTC date: between 00:00 and 07:00 in Bangkok the UTC date is
// still yesterday.
export function bangkokDate(offsetDays = 0): string {
  return new Date(Date.now() + offsetDays * 86_400_000).toLocaleDateString(
    "en-CA",
    { timeZone: "Asia/Bangkok" },
  );
}
