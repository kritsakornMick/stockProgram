import "server-only";

import { redirect } from "next/navigation";
import { cache } from "react";

import {
  STRICT_ACCESS_SETTINGS,
  decideAccess,
  hasAdminRights,
  needsMfa,
  pathForDenial,
  type AccessFacts,
  type AccessSettings,
  type AppRole,
  type AssuranceLevel,
  type CurrentUser,
  type GuardOptions,
} from "@/lib/access";
import { actionError, type ActionResult } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/types/database";
import type { SupabaseClient } from "@supabase/supabase-js";

export type { AppRole, CurrentUser, GuardOptions } from "@/lib/access";

// The switch admin_mfa_required (owner decision 2026-10-13), read once per request with the
// caller's own client (every staff-level user may read app_settings). Only the value false turns
// the requirement off; a failed read, a missing row or any other value counts as "required", the
// same fail-closed rule as private.admin_mfa_required() in the database.
export const readAccessSettings = cache(async (): Promise<AccessSettings> => {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("app_settings")
    .select("value")
    .eq("key", "admin_mfa_required")
    .maybeSingle();
  if (error) {
    logger.error("auth.admin_mfa_setting_failed", error);
    return STRICT_ACCESS_SETTINGS;
  }
  return { adminMfaRequired: data?.value !== false };
});

// Reads the verified identity (getClaims validates the JWT; getSession is never trusted on the
// server) and the user's own profile through the user-scoped client, so RLS applies. A missing
// or inactive profile reads as "no-profile": the user has zero access (docs/STANDARDS.md §5.5).
// Memoised per request.
const readAccessFacts = cache(async (): Promise<AccessFacts> => {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  const claims = data?.claims;
  if (error || !claims?.sub) return { status: "anonymous" };

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select(
      "role, customer_id, full_name, must_change_password, is_demo, consumer_access",
    )
    .eq("id", claims.sub)
    .maybeSingle();

  if (profileError) {
    logger.error("auth.profile_read_failed", profileError);
    return { status: "no-profile" };
  }
  if (!profile) return { status: "no-profile" };

  const aal: AssuranceLevel = claims.aal === "aal2" ? "aal2" : "aal1";
  // A demo account is read-only unless the switch demo_can_edit is on; the database decides
  // (public.demo_read_only). When the answer cannot be read, it stays read-only.
  let demoReadOnly = false;
  if (profile.is_demo) {
    const { data: readOnly, error: demoError } =
      await supabase.rpc("demo_read_only");
    if (demoError) logger.error("auth.demo_mode_read_failed", demoError);
    demoReadOnly = demoError ? true : readOnly !== false;
  }
  // Only an admin's rules depend on the switch, so other roles skip the extra read.
  const settings =
    profile.role === "admin"
      ? await readAccessSettings()
      : STRICT_ACCESS_SETTINGS;
  return {
    status: "ok",
    user: {
      id: claims.sub,
      email: typeof claims.email === "string" ? claims.email : "",
      role: profile.role,
      customerId: profile.customer_id,
      fullName: profile.full_name,
      mustChangePassword: profile.must_change_password,
      isDemoAccount: profile.is_demo,
      isDemo: demoReadOnly,
      consumerAccess: profile.consumer_access,
      aal,
      adminRights: hasAdminRights(profile.role, aal, settings),
    },
  };
});

// Only asked for when an aal1 session may need aal2 (an admin, or a page that requires MFA), so
// most requests skip this extra call.
async function hasVerifiedTotpFactor(): Promise<boolean> {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.mfa.listFactors();
  if (error) {
    logger.error("auth.list_factors_failed", error);
    return false;
  }
  return data.totp.some((factor) => factor.status === "verified");
}

async function evaluate(options: GuardOptions) {
  const facts = await readAccessFacts();
  const settings =
    facts.status === "ok" && facts.user.role === "admin"
      ? await readAccessSettings()
      : STRICT_ACCESS_SETTINGS;
  const needsFactorLookup =
    facts.status === "ok" &&
    (!options.roles || options.roles.includes(facts.user.role)) &&
    (needsMfa(facts.user.role, options, settings) ||
      facts.user.role === "admin") &&
    facts.user.aal !== "aal2" &&
    !options.allowAal1;
  const hasFactor = needsFactorLookup ? await hasVerifiedTotpFactor() : false;
  return {
    outcome: decideAccess(facts, hasFactor, options, settings),
    role: facts.status === "ok" ? facts.user.role : undefined,
  };
}

// For pages and layouts: returns the user or redirects to the right page. This is UX; the real
// enforcement is RLS and the RPC checks.
export async function requireRole(
  roles: readonly AppRole[],
  options: Omit<GuardOptions, "roles"> = {},
): Promise<CurrentUser> {
  const { outcome, role } = await evaluate({ ...options, roles });
  if (!outcome.ok) redirect(pathForDenial(outcome.reason, role));
  return outcome.user;
}

export async function requireUser(
  options: Omit<GuardOptions, "roles"> = {},
): Promise<CurrentUser> {
  const { outcome, role } = await evaluate(options);
  if (!outcome.ok) redirect(pathForDenial(outcome.reason, role));
  return outcome.user;
}

// For server actions: the same rules, but a refusal is returned as FORBIDDEN instead of a
// redirect, so the client can react (for example by opening /mfa/verify).
export async function authorizeAction(
  roles: readonly AppRole[] | undefined,
  options: Omit<GuardOptions, "roles"> = {},
): Promise<ActionResult<CurrentUser>> {
  const { outcome } = await evaluate({ ...options, roles });
  if (!outcome.ok) return { ok: false, error: actionError("FORBIDDEN") };
  return { ok: true, data: outcome.user };
}

// File endpoints distinguish an anonymous visitor (401) from an authenticated user without access (403).
export async function authorizeFileRequest(roles: readonly AppRole[]) {
  const { outcome } = await evaluate({ roles });
  if (outcome.ok) return { ok: true as const, user: outcome.user };
  const facts = await readAccessFacts();
  return {
    ok: false as const,
    status: facts.status === "anonymous" ? 401 : 403,
    error: actionError("FORBIDDEN"),
  };
}

// A user-scoped client that exists only after the role check passed. Pages render their data
// components in parallel with the layout's guard, so a signed-out visitor would otherwise
// trigger anonymous queries (permission denied, 42501) before the redirect happens. Page-level
// data components create their client through this instead of createClient() (Phase 1 review
// MINOR-4).
export async function createGuardedClient(
  roles: readonly AppRole[],
  options: Omit<GuardOptions, "roles"> = {},
): Promise<SupabaseClient<Database>> {
  await requireRole(roles, options);
  return createClient();
}
