import { describe, expect, it, vi } from "vitest";

import {
  DEMO_ACCOUNTS,
  isDemoLoginEnabled,
  signInAsDemo,
  type DemoSignInDeps,
} from "@/features/auth/demo-login";
import { parseEnv, serverEnvSchema } from "@/lib/env";
import { ERROR_MESSAGES } from "@/lib/errors";

// DEMO_LOGIN_ENABLED as the server environment schema returns it.
function parseEnvForDemo(value: string | undefined): string | undefined {
  return parseEnv(
    serverEnvSchema,
    {
      APP_ENV: "development",
      SUPABASE_SECRET_KEY: "x",
      TRACKING_IP_HMAC_SECRET: "a".repeat(64),
      DEMO_LOGIN_ENABLED: value,
    },
    "server",
  ).DEMO_LOGIN_ENABLED;
}

function deps(overrides: Partial<DemoSignInDeps> = {}) {
  const calls = { createToken: vi.fn(), readProfile: vi.fn(), redeem: vi.fn() };
  const value: DemoSignInDeps = {
    enabled: true,
    createToken: async (email) => {
      calls.createToken(email);
      return { tokenHash: "hash-1", userId: "user-1" };
    },
    readProfile: async (userId) => {
      calls.readProfile(userId);
      return { role: "staff", isActive: true, isDemo: true };
    },
    redeemToken: async (tokenHash) => {
      calls.redeem(tokenHash);
      return true;
    },
    ...overrides,
  };
  return { value, calls };
}

describe("isDemoLoginEnabled", () => {
  it("is on only for the exact value true", () => {
    expect(isDemoLoginEnabled("true")).toBe(true);
    for (const other of [
      undefined,
      "",
      "false",
      "TRUE",
      "True",
      "1",
      " true",
      "true ",
    ]) {
      expect(isDemoLoginEnabled(other)).toBe(false);
    }
  });

  it("reads the raw string from the server environment schema", () => {
    expect(parseEnvForDemo("true")).toBe("true");
    expect(parseEnvForDemo("")).toBeUndefined();
    expect(parseEnvForDemo(undefined)).toBeUndefined();
  });
});

describe("signInAsDemo", () => {
  it("refuses while the switch is off and touches nothing", async () => {
    const { value, calls } = deps({ enabled: false });
    const result = await signInAsDemo("staff", value);
    expect(result).toEqual({
      ok: false,
      error: { code: "FORBIDDEN", message: ERROR_MESSAGES.FORBIDDEN },
    });
    expect(calls.createToken).not.toHaveBeenCalled();
    expect(calls.readProfile).not.toHaveBeenCalled();
    expect(calls.redeem).not.toHaveBeenCalled();
  });

  it.each([undefined, null, "", "admin", "STAFF", "staff ", 1, {}, ["staff"]])(
    "refuses an unknown kind (%j) before any call to Supabase",
    async (kind) => {
      const { value, calls } = deps();
      const result = await signInAsDemo(kind, value);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.code).toBe("VALIDATION_FAILED");
      expect(calls.createToken).not.toHaveBeenCalled();
    },
  );

  it("takes the email only from the fixed map, whatever else the request carries", async () => {
    for (const kind of ["staff", "customer"] as const) {
      const { value, calls } = deps({
        readProfile: async () => ({
          role: DEMO_ACCOUNTS[kind].role,
          isActive: true,
          isDemo: true,
        }),
      });
      // The function accepts one input only, the kind. An object that smuggles an email is not a kind.
      const smuggled = { kind, email: "admin@example.com" };
      expect((await signInAsDemo(smuggled, value)).ok).toBe(false);
      expect(calls.createToken).not.toHaveBeenCalled();

      const result = await signInAsDemo(kind, value);
      expect(result.ok).toBe(true);
      expect(calls.createToken).toHaveBeenCalledTimes(1);
      expect(calls.createToken).toHaveBeenCalledWith(DEMO_ACCOUNTS[kind].email);
    }
    expect(DEMO_ACCOUNTS.staff.email).toBe("demo-staff@seed.example.com");
    expect(DEMO_ACCOUNTS.customer.email).toBe("demo-customer@seed.example.com");
  });

  it("sends the role's home page and redeems the token it was given", async () => {
    const staff = deps();
    expect(await signInAsDemo("staff", staff.value)).toEqual({
      ok: true,
      redirectTo: "/dashboard",
    });
    expect(staff.calls.redeem).toHaveBeenCalledWith("hash-1");

    const customer = deps({
      readProfile: async () => ({
        role: "customer",
        isActive: true,
        isDemo: true,
      }),
    });
    expect(await signInAsDemo("customer", customer.value)).toEqual({
      ok: true,
      redirectTo: "/portal",
    });
  });

  it("never opens a session for an account that is not a demo account", async () => {
    const cases = [
      { role: "staff", isActive: true, isDemo: false },
      { role: "admin", isActive: true, isDemo: true },
      { role: "staff", isActive: false, isDemo: true },
    ] as const;
    for (const profile of cases) {
      const { value, calls } = deps({ readProfile: async () => profile });
      const result = await signInAsDemo("staff", value);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.code).toBe("FORBIDDEN");
      expect(calls.redeem).not.toHaveBeenCalled();
    }
    const missing = deps({ readProfile: async () => null });
    expect((await signInAsDemo("staff", missing.value)).ok).toBe(false);
    expect(missing.calls.redeem).not.toHaveBeenCalled();
  });

  it("fails cleanly when Supabase gives no token or refuses the token", async () => {
    const noToken = deps({ createToken: async () => null });
    const first = await signInAsDemo("staff", noToken.value);
    expect(first.ok).toBe(false);
    expect(noToken.calls.redeem).not.toHaveBeenCalled();

    const refused = deps({ redeemToken: async () => false });
    const second = await signInAsDemo("staff", refused.value);
    expect(second.ok).toBe(false);
  });

  it("never puts the token in the result", async () => {
    const { value } = deps();
    expect(JSON.stringify(await signInAsDemo("staff", value))).not.toContain(
      "hash-1",
    );
  });
});
