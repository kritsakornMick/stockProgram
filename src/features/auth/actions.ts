"use server";

import { createClient as createVerifierClient } from "@supabase/supabase-js";
import { redirect } from "next/navigation";

import { isDemoLoginEnabled, signInAsDemo } from "@/features/auth/demo-login";
import { changePasswordSchema, loginSchema } from "@/features/auth/schemas";
import { requireUser } from "@/lib/auth";
import { actionError } from "@/lib/errors";
import { publicEnv } from "@/lib/env";
import { serverEnv } from "@/lib/env.server";
import {
  failureFrom,
  fieldErrorsFrom,
  formDataToObject,
  type FormState,
} from "@/lib/form-state";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

// After login or a password change the browser does a full page load of "/" (see HardRedirect).
// A client-side navigation could reuse a cached redirect that was computed before the change.
function signedInResult(): FormState {
  return { ok: true, data: { redirectTo: "/" } };
}

// Signs the user out and returns to the login page. Safe to call when already signed out.
export async function signOutAction(): Promise<void> {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}

// Email + password login. Errors never reveal whether the email exists. After a successful
// login the user goes to "/", which routes by role and applies the MFA / password rules.
export async function loginAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = loginSchema.safeParse(formDataToObject(formData));
  if (!parsed.success) {
    return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error) };
  }

  const supabase = await createClient();
  const { data: signedIn, error } = await supabase.auth.signInWithPassword(
    parsed.data,
  );
  if (error) {
    // Supabase only reports a ban after the password was right, so this reveals nothing.
    const code =
      error.code === "user_banned" ? "ACCOUNT_DISABLED" : "INVALID_CREDENTIALS";
    return { ok: false, error: actionError(code).message };
  }

  // A user without an (active) profile has no access: end the session right away.
  const { data: profile } = await supabase
    .from("profiles")
    .select("id")
    .eq("id", signedIn.user.id)
    .maybeSingle();
  if (!profile) {
    await supabase.auth.signOut();
    return { ok: false, error: actionError("ACCOUNT_DISABLED").message };
  }

  return signedInResult();
}

// One-click read-only demo sign-in (the two buttons under the login form, shown only while
// DEMO_LOGIN_ENABLED is "true"). The form sends just a kind; the email comes from a fixed map in
// demo-login.ts. Nothing about the one-time token is returned to the browser.
export async function demoSignInAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const result = await signInAsDemo(formData.get("kind"), {
    enabled: isDemoLoginEnabled(serverEnv.DEMO_LOGIN_ENABLED),
    // The secret-key client is needed here and only here: a passwordless sign-in token can be
    // issued only by the Auth admin API, and the profile is read before any session exists. The
    // email is one of the two fixed demo addresses, never a value from the request.
    createToken: async (email) => {
      const { data, error } = await createAdminClient().auth.admin.generateLink(
        { type: "magiclink", email },
      );
      if (error || !data.properties?.hashed_token || !data.user?.id) {
        logger.error("auth.demo_link_failed", error);
        return null;
      }
      return { tokenHash: data.properties.hashed_token, userId: data.user.id };
    },
    readProfile: async (userId) => {
      const { data, error } = await createAdminClient()
        .from("profiles")
        .select("role, is_active, is_demo")
        .eq("id", userId)
        .maybeSingle();
      if (error || !data) {
        logger.error("auth.demo_profile_failed", error);
        return null;
      }
      return {
        role: data.role,
        isActive: data.is_active,
        isDemo: data.is_demo,
      };
    },
    redeemToken: async (tokenHash) => {
      const supabase = await createClient();
      const { error } = await supabase.auth.verifyOtp({
        token_hash: tokenHash,
        type: "magiclink",
      });
      if (error) logger.error("auth.demo_verify_failed", error);
      return !error;
    },
  });
  if (!result.ok) return failureFrom(result.error);
  return { ok: true, data: { redirectTo: result.redirectTo } };
}

// Sets a new password for the signed-in user and clears must_change_password.
export async function changePasswordAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireUser({
    allowPasswordChange: true,
    allowAal1: true,
  });
  // The demo accounts are shared and sign in without a password: nobody may change their password.
  if (user.isDemoAccount) {
    return { ok: false, error: actionError("DEMO_READ_ONLY").message };
  }

  const parsed = changePasswordSchema.safeParse(formDataToObject(formData));
  if (!parsed.success) {
    return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error) };
  }

  // Check the current password with a throwaway client, so the real session is untouched.
  const verifier = createVerifierClient(
    publicEnv.NEXT_PUBLIC_SUPABASE_URL,
    publicEnv.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const { error: verifyError } = await verifier.auth.signInWithPassword({
    email: user.email,
    password: parsed.data.currentPassword,
  });
  if (verifyError) {
    return {
      ok: false,
      fieldErrors: { currentPassword: "รหัสผ่านปัจจุบันไม่ถูกต้อง" },
    };
  }

  const supabase = await createClient();
  const { error: updateError } = await supabase.auth.updateUser({
    password: parsed.data.newPassword,
  });
  if (updateError) {
    logger.error("auth.password_update_failed", updateError);
    return { ok: false, error: actionError("UNKNOWN").message };
  }

  // The admin client is needed because users have no UPDATE access to profiles (RLS). The
  // caller's identity was verified above and only their own row is touched.
  const admin = createAdminClient();
  const { error: flagError } = await admin
    .from("profiles")
    .update({ must_change_password: false })
    .eq("id", user.id);
  if (flagError) {
    logger.error("auth.clear_must_change_failed", flagError);
    return { ok: false, error: actionError("UNKNOWN").message };
  }

  return signedInResult();
}
