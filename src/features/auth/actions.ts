"use server";

import { createClient as createVerifierClient } from "@supabase/supabase-js";
import { redirect } from "next/navigation";

import { changePasswordSchema, loginSchema } from "@/features/auth/schemas";
import { requireUser } from "@/lib/auth";
import { actionError } from "@/lib/errors";
import { publicEnv } from "@/lib/env";
import {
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

// Sets a new password for the signed-in user and clears must_change_password.
export async function changePasswordAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireUser({
    allowPasswordChange: true,
    allowAal1: true,
  });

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
