import { describe, expect, it } from "vitest";

import {
  decideAccess,
  hasAdminRights,
  homePathFor,
  needsMfa,
  pathForDenial,
  type AccessFacts,
  type AppRole,
  type AssuranceLevel,
  type CurrentUser,
} from "@/lib/access";

function user(
  role: AppRole,
  overrides: Partial<CurrentUser> = {},
): AccessFacts {
  return {
    status: "ok",
    user: {
      id: "u1",
      email: "a@example.com",
      role,
      customerId: role === "customer" ? "c1" : null,
      fullName: "Test",
      mustChangePassword: false,
      isDemoAccount: false,
      isDemo: false,
      aal: "aal1" as AssuranceLevel,
      adminRights: false,
      ...overrides,
    },
  };
}

describe("decideAccess", () => {
  it("denies anonymous visitors and users without a profile", () => {
    expect(decideAccess({ status: "anonymous" }, false)).toEqual({
      ok: false,
      reason: "anonymous",
    });
    expect(decideAccess({ status: "no-profile" }, false)).toEqual({
      ok: false,
      reason: "no-access",
    });
  });

  it("lets staff and customers in without MFA", () => {
    expect(decideAccess(user("staff"), false).ok).toBe(true);
    expect(decideAccess(user("customer"), false).ok).toBe(true);
  });

  it("sends an admin without a factor to MFA enrolment, and with a factor to verification", () => {
    expect(decideAccess(user("admin"), false)).toEqual({
      ok: false,
      reason: "mfa-enroll",
    });
    expect(decideAccess(user("admin"), true)).toEqual({
      ok: false,
      reason: "mfa-verify",
    });
  });

  it("lets an aal2 admin in", () => {
    expect(decideAccess(user("admin", { aal: "aal2" }), true).ok).toBe(true);
  });

  it("requires aal2 for staff when the page asks for mfa", () => {
    expect(decideAccess(user("staff"), true, { mfa: true })).toEqual({
      ok: false,
      reason: "mfa-verify",
    });
    expect(decideAccess(user("staff"), false, { mfa: true })).toEqual({
      ok: false,
      reason: "mfa-enroll",
    });
    expect(
      decideAccess(user("staff", { aal: "aal2" }), true, { mfa: true }).ok,
    ).toBe(true);
  });

  it("forces a password change before anything else for users without a factor", () => {
    expect(
      decideAccess(user("admin", { mustChangePassword: true }), false),
    ).toEqual({ ok: false, reason: "password-change" });
    expect(
      decideAccess(user("staff", { mustChangePassword: true }), false),
    ).toEqual({ ok: false, reason: "password-change" });
  });

  it("verifies an existing factor before the password change", () => {
    expect(
      decideAccess(user("admin", { mustChangePassword: true }), true),
    ).toEqual({ ok: false, reason: "mfa-verify" });
  });

  it("keeps the setup pages reachable", () => {
    const facts = user("admin", { mustChangePassword: true });
    expect(
      decideAccess(facts, false, {
        allowPasswordChange: true,
        allowAal1: true,
      }).ok,
    ).toBe(true);
  });

  it("sends a user of the wrong role home before any MFA or password step", () => {
    expect(decideAccess(user("staff"), false, { roles: ["admin"] })).toEqual({
      ok: false,
      reason: "wrong-role",
    });
    expect(
      decideAccess(user("customer"), false, { roles: ["admin", "staff"] }),
    ).toEqual({ ok: false, reason: "wrong-role" });
    expect(
      decideAccess(user("admin", { aal: "aal2" }), true, {
        roles: ["admin"],
        mfa: true,
      }).ok,
    ).toBe(true);
  });
});

// Owner decision 2026-10-13: the switch admin_mfa_required. The default of decideAccess is the
// strict value (ON), which every test above relies on.
describe("decideAccess with the admin MFA switch", () => {
  const off = { adminMfaRequired: false };
  const on = { adminMfaRequired: true };
  const adminPages = { roles: ["admin"] as const, mfa: true };

  it("OFF: an admin without a factor signs in with the password only", () => {
    expect(decideAccess(user("admin"), false, {}, off).ok).toBe(true);
    expect(decideAccess(user("admin"), false, adminPages, off).ok).toBe(true);
  });

  it("OFF: the password change still comes first for an admin without a factor", () => {
    expect(
      decideAccess(user("admin", { mustChangePassword: true }), false, {}, off),
    ).toEqual({ ok: false, reason: "password-change" });
  });

  it("OFF: an admin who has a verified factor is still asked for it", () => {
    expect(decideAccess(user("admin"), true, {}, off)).toEqual({
      ok: false,
      reason: "mfa-verify",
    });
    expect(decideAccess(user("admin"), true, adminPages, off)).toEqual({
      ok: false,
      reason: "mfa-verify",
    });
    expect(
      decideAccess(user("admin", { mustChangePassword: true }), true, {}, off),
    ).toEqual({ ok: false, reason: "mfa-verify" });
    expect(decideAccess(user("admin", { aal: "aal2" }), true, {}, off).ok).toBe(
      true,
    );
  });

  it("OFF: the MFA pages stay reachable at aal1", () => {
    expect(decideAccess(user("admin"), true, { allowAal1: true }, off).ok).toBe(
      true,
    );
  });

  it("ON: today's behaviour, an admin must reach aal2", () => {
    expect(decideAccess(user("admin"), false, {}, on)).toEqual({
      ok: false,
      reason: "mfa-enroll",
    });
    expect(decideAccess(user("admin"), true, adminPages, on)).toEqual({
      ok: false,
      reason: "mfa-verify",
    });
    expect(decideAccess(user("admin", { aal: "aal2" }), true, {}, on).ok).toBe(
      true,
    );
    expect(decideAccess(user("admin"), false)).toEqual(
      decideAccess(user("admin"), false, {}, on),
    );
  });

  it("staff and customers follow the same rules under both settings", () => {
    for (const settings of [off, on]) {
      expect(decideAccess(user("staff"), false, {}, settings).ok).toBe(true);
      expect(decideAccess(user("staff"), true, {}, settings).ok).toBe(true);
      expect(decideAccess(user("customer"), true, {}, settings).ok).toBe(true);
      expect(
        decideAccess(user("staff"), true, { mfa: true }, settings),
      ).toEqual({ ok: false, reason: "mfa-verify" });
      expect(
        decideAccess(user("staff"), false, { mfa: true }, settings),
      ).toEqual({ ok: false, reason: "mfa-enroll" });
    }
  });

  it("needsMfa follows the switch for admins only", () => {
    expect(needsMfa("admin", {}, off)).toBe(false);
    expect(needsMfa("admin", { mfa: true }, off)).toBe(false);
    expect(needsMfa("admin", {}, on)).toBe(true);
    expect(needsMfa("admin", {})).toBe(true);
    expect(needsMfa("staff", {}, off)).toBe(false);
    expect(needsMfa("staff", { mfa: true }, off)).toBe(true);
    expect(needsMfa("customer", {}, on)).toBe(false);
  });

  it("hasAdminRights mirrors private.is_admin()", () => {
    expect(hasAdminRights("admin", "aal1", off)).toBe(true);
    expect(hasAdminRights("admin", "aal1", on)).toBe(false);
    expect(hasAdminRights("admin", "aal2", on)).toBe(true);
    expect(hasAdminRights("staff", "aal2", off)).toBe(false);
    expect(hasAdminRights("customer", "aal2", on)).toBe(false);
  });
});

describe("paths", () => {
  it("routes roles to their home", () => {
    expect(homePathFor("admin")).toBe("/dashboard");
    expect(homePathFor("staff")).toBe("/dashboard");
    expect(homePathFor("customer")).toBe("/portal");
  });

  it("maps every denial to a page", () => {
    expect(pathForDenial("anonymous", undefined)).toBe("/login");
    expect(pathForDenial("no-access", undefined)).toBe("/auth/denied");
    expect(pathForDenial("password-change", "staff")).toBe("/account/password");
    expect(pathForDenial("mfa-verify", "admin")).toBe("/mfa/verify");
    expect(pathForDenial("mfa-enroll", "admin")).toBe("/mfa/enroll");
    expect(pathForDenial("wrong-role", "customer")).toBe("/portal");
    expect(pathForDenial("wrong-role", "staff")).toBe("/dashboard");
  });
});
