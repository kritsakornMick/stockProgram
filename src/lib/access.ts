// Pure access rules. No I/O here, so every rule is unit-tested (tests/unit/access.test.ts).
// src/lib/auth.ts gathers the facts (session, profile, MFA factors) and applies these rules.

export type AppRole = "admin" | "staff" | "customer";
export type AssuranceLevel = "aal1" | "aal2";

export type CurrentUser = {
  id: string;
  email: string;
  role: AppRole;
  customerId: string | null;
  fullName: string;
  mustChangePassword: boolean;
  aal: AssuranceLevel;
};

export type GuardOptions = {
  // Pages/actions limited to some roles. Omit for "any signed-in user with a profile".
  roles?: readonly AppRole[];
  // Require an MFA-verified session (aal2). Admins always need it, so this matters for the
  // admin-only pages and actions (docs/STANDARDS.md §5.5) and for optional MFA users.
  mfa?: boolean;
  // The password-change and MFA pages must stay reachable while the user is not done yet.
  allowPasswordChange?: boolean;
  allowAal1?: boolean;
};

export type DenyReason =
  | "anonymous"
  | "no-access"
  | "password-change"
  | "mfa-verify"
  | "mfa-enroll"
  | "wrong-role";

export type AccessFacts =
  | { status: "anonymous" }
  // Signed in, but the profile is missing or inactive: zero access.
  | { status: "no-profile" }
  | { status: "ok"; user: CurrentUser };

// Where each role lands after login. Customers never see the staff area and vice versa.
export function homePathFor(role: AppRole): string {
  return role === "customer" ? "/portal" : "/dashboard";
}

export function needsMfa(role: AppRole, options: GuardOptions): boolean {
  return role === "admin" || options.mfa === true;
}

// Order matters: a user who already has a second factor verifies it before anything else, because
// Supabase may refuse a password change on an aal1 session once a factor exists. A user without a
// factor changes the temporary password first and enrols afterwards.
export function decideAccess(
  facts: AccessFacts,
  hasVerifiedFactor: boolean,
  options: GuardOptions = {},
): { ok: true; user: CurrentUser } | { ok: false; reason: DenyReason } {
  if (facts.status === "anonymous") return { ok: false, reason: "anonymous" };
  if (facts.status === "no-profile") return { ok: false, reason: "no-access" };
  const { user } = facts;

  // A user who may not see this page at all is sent home first, instead of being asked to
  // enrol in MFA for a page they cannot use.
  if (options.roles && !options.roles.includes(user.role)) {
    return { ok: false, reason: "wrong-role" };
  }

  const missingMfa =
    needsMfa(user.role, options) && user.aal !== "aal2" && !options.allowAal1;

  if (missingMfa && hasVerifiedFactor) {
    return { ok: false, reason: "mfa-verify" };
  }
  if (user.mustChangePassword && !options.allowPasswordChange) {
    return { ok: false, reason: "password-change" };
  }
  if (missingMfa) {
    return { ok: false, reason: "mfa-enroll" };
  }
  return { ok: true, user };
}

export function pathForDenial(
  reason: DenyReason,
  role: AppRole | undefined,
): string {
  switch (reason) {
    case "anonymous":
      return "/login";
    case "no-access":
      return "/auth/denied";
    case "password-change":
      return "/account/password";
    case "mfa-verify":
      return "/mfa/verify";
    case "mfa-enroll":
      return "/mfa/enroll";
    case "wrong-role":
      return role ? homePathFor(role) : "/login";
  }
}
