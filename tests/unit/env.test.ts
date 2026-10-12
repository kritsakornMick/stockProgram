import { describe, expect, it } from "vitest";

import { parseEnv, publicEnvSchema, serverEnvSchema } from "@/lib/env";

describe("parseEnv", () => {
  it("returns typed values for a valid environment", () => {
    const env = parseEnv(
      publicEnvSchema,
      {
        NEXT_PUBLIC_APP_URL: "http://localhost:3000",
        NEXT_PUBLIC_SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co",
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "pk",
      },
      "public",
    );
    expect(env.NEXT_PUBLIC_APP_URL).toBe("http://localhost:3000");
  });

  it("treats empty strings as missing and names every bad variable", () => {
    expect(() =>
      parseEnv(
        publicEnvSchema,
        {
          NEXT_PUBLIC_APP_URL: "",
          NEXT_PUBLIC_SUPABASE_URL: "",
          NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "",
        },
        "public",
      ),
    ).toThrow(
      /NEXT_PUBLIC_APP_URL[\s\S]*NEXT_PUBLIC_SUPABASE_URL[\s\S]*NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY/,
    );
  });

  it("never includes a variable's value in the error message", () => {
    const secretLookingValue = "not-a-url-but-a-secret-1234";
    let message = "";
    try {
      parseEnv(
        serverEnvSchema,
        { APP_ENV: secretLookingValue, SUPABASE_SECRET_KEY: "" },
        "server",
      );
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain("APP_ENV");
    expect(message).toContain("SUPABASE_SECRET_KEY");
    expect(message).not.toContain(secretLookingValue);
  });

  it("rejects an APP_ENV other than development or production", () => {
    expect(() =>
      parseEnv(
        serverEnvSchema,
        {
          APP_ENV: "staging",
          SUPABASE_SECRET_KEY: "x",
          TRACKING_IP_HMAC_SECRET: "a".repeat(64),
        },
        "server",
      ),
    ).toThrow(/APP_ENV/);
  });

  it("requires the tracking secret to be 64 hex characters", () => {
    const base = { APP_ENV: "development", SUPABASE_SECRET_KEY: "x" };
    expect(() =>
      parseEnv(
        serverEnvSchema,
        { ...base, TRACKING_IP_HMAC_SECRET: "short" },
        "server",
      ),
    ).toThrow(/TRACKING_IP_HMAC_SECRET/);
    expect(() => parseEnv(serverEnvSchema, base, "server")).toThrow(
      /TRACKING_IP_HMAC_SECRET/,
    );
    expect(
      parseEnv(
        serverEnvSchema,
        { ...base, TRACKING_IP_HMAC_SECRET: "a".repeat(64) },
        "server",
      ).TRACKING_IP_HMAC_SECRET,
    ).toHaveLength(64);
  });
});
