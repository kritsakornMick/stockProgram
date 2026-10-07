import { describe, expect, it } from "vitest";

import {
  decideAccess,
  homePathFor,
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
      aal: "aal1" as AssuranceLevel,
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
