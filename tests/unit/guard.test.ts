import { describe, expect, it } from "vitest";

import { isDevEnvironment } from "../../scripts/lib/guard";

const REF = "abcdefghijklmnopqrst";

const devEnv = {
  APP_ENV: "development",
  SUPABASE_DEV_PROJECT_REF: REF,
  NEXT_PUBLIC_SUPABASE_URL: `https://${REF}.supabase.co`,
  SUPABASE_DB_URL: `postgresql://postgres.${REF}:pw@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres`,
};

describe("isDevEnvironment", () => {
  it("passes when APP_ENV is development and both URLs contain the dev ref", () => {
    expect(isDevEnvironment(devEnv)).toEqual({ ok: true });
  });

  it("fails when APP_ENV is production", () => {
    const result = isDevEnvironment({ ...devEnv, APP_ENV: "production" });
    expect(result.ok).toBe(false);
  });

  it("fails when APP_ENV is missing", () => {
    const result = isDevEnvironment({ ...devEnv, APP_ENV: undefined });
    expect(result.ok).toBe(false);
  });

  it("fails when the dev ref is missing", () => {
    const result = isDevEnvironment({
      ...devEnv,
      SUPABASE_DEV_PROJECT_REF: undefined,
    });
    expect(result.ok).toBe(false);
  });

  it("fails when the dev ref is blank or too short to be a real ref", () => {
    expect(
      isDevEnvironment({ ...devEnv, SUPABASE_DEV_PROJECT_REF: "" }).ok,
    ).toBe(false);
    expect(
      isDevEnvironment({ ...devEnv, SUPABASE_DEV_PROJECT_REF: "abc" }).ok,
    ).toBe(false);
  });

  it("fails when the Supabase URL points at another project", () => {
    const result = isDevEnvironment({
      ...devEnv,
      NEXT_PUBLIC_SUPABASE_URL: "https://zzzzzzzzzzzzzzzzzzzz.supabase.co",
    });
    expect(result).toEqual({
      ok: false,
      reason: "NEXT_PUBLIC_SUPABASE_URL does not point at the dev project",
    });
  });

  it("fails when the DB URL points at another project", () => {
    const result = isDevEnvironment({
      ...devEnv,
      SUPABASE_DB_URL:
        "postgresql://postgres.zzzzzzzzzzzzzzzzzzzz:pw@host:5432/postgres",
    });
    expect(result).toEqual({
      ok: false,
      reason: "SUPABASE_DB_URL does not point at the dev project",
    });
  });

  it("fails when a URL is missing", () => {
    expect(
      isDevEnvironment({ ...devEnv, NEXT_PUBLIC_SUPABASE_URL: undefined }).ok,
    ).toBe(false);
    expect(isDevEnvironment({ ...devEnv, SUPABASE_DB_URL: undefined }).ok).toBe(
      false,
    );
  });
});
