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
  // A demo account (profiles.is_demo): shared, signs in without a password, never sees or changes
  // end-buyer data and never changes its password.
  isDemoAccount: boolean;
  // A demo account that may not write right now (app_settings demo_can_edit off). The database
  // refuses its writes; screens and file endpoints use this to say so before doing any work.
  isDemo: boolean;
  consumerAccess?: boolean;
  aal: AssuranceLevel;
  // True when the database treats this user as admin right now: an admin, and an aal2 session
  // when the switch admin_mfa_required is on. Mirrors private.is_admin(); screens use it to
  // show admin-only controls.
  adminRights: boolean;
};

// The security setting the access rules depend on (app_settings admin_mfa_required, owner
// decision 2026-10-13). The default is the strict value: when in doubt, MFA is required.
export type AccessSettings = { adminMfaRequired: boolean };
export const STRICT_ACCESS_SETTINGS: AccessSettings = {
  adminMfaRequired: true,
};

// The same rule as private.is_admin() in the database.
export function hasAdminRights(
  role: AppRole,
  aal: AssuranceLevel,
  settings: AccessSettings,
): boolean {
  return role === "admin" && (!settings.adminMfaRequired || aal === "aal2");
}

export type GuardOptions = {
  // Pages/actions limited to some roles. Omit for "any signed-in user with a profile".
  roles?: readonly AppRole[];
  // Require an MFA-verified session (aal2). For an admin this applies only while the switch
  // admin_mfa_required is on (docs/STANDARDS.md §5.5); for other roles it is always honoured.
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

// An admin needs the second step only while the switch is on. Other roles need it only when the
// page asks for it.
export function needsMfa(
  role: AppRole,
  options: GuardOptions,
  settings: AccessSettings = STRICT_ACCESS_SETTINGS,
): boolean {
  if (role === "admin") return settings.adminMfaRequired;
  return options.mfa === true;
}

// Whether the session must still be raised to aal2. An admin who has a verified factor is asked
// for it even while the switch is off, because they enrolled on purpose. Staff and customers are
// asked only when the page requires it (their MFA is optional).
export function missingSecondStep(
  user: CurrentUser,
  hasVerifiedFactor: boolean,
  options: GuardOptions,
  settings: AccessSettings,
): boolean {
  if (user.aal === "aal2" || options.allowAal1) return false;
  return (
    needsMfa(user.role, options, settings) ||
    (user.role === "admin" && hasVerifiedFactor)
  );
}

// Order matters: a user who already has a second factor verifies it before anything else, because
// Supabase may refuse a password change on an aal1 session once a factor exists. A user without a
// factor changes the temporary password first and enrols afterwards.
export function decideAccess(
  facts: AccessFacts,
  hasVerifiedFactor: boolean,
  options: GuardOptions = {},
  settings: AccessSettings = STRICT_ACCESS_SETTINGS,
): { ok: true; user: CurrentUser } | { ok: false; reason: DenyReason } {
  if (facts.status === "anonymous") return { ok: false, reason: "anonymous" };
  if (facts.status === "no-profile") return { ok: false, reason: "no-access" };
  const { user } = facts;

  // A user who may not see this page at all is sent home first, instead of being asked to
  // enrol in MFA for a page they cannot use.
  if (options.roles && !options.roles.includes(user.role)) {
    return { ok: false, reason: "wrong-role" };
  }

  const missingMfa = missingSecondStep(
    user,
    hasVerifiedFactor,
    options,
    settings,
  );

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
