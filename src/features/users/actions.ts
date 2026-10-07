"use server";

import { revalidatePath } from "next/cache";

import { logAdminAction } from "@/features/users/admin-audit";
import {
  createUserSchema,
  updateUserSchema,
  userIdSchema,
} from "@/features/users/schemas";
import { authorizeAction } from "@/lib/auth";
import { actionError, toActionError } from "@/lib/errors";
import {
  failureFrom,
  fieldErrorsFrom,
  formDataToObject,
  type FormState,
} from "@/lib/form-state";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { generateTempPassword } from "@/lib/temp-password";

// User management. Every action starts with authorizeAction(["admin"], { mfa: true }) and only
// then touches the admin (secret-key) client: creating, banning and re-passwording auth users
// is impossible with a user session, which is exactly why this client is allowed here.

const FORBIDDEN: FormState = failureFrom(actionError("FORBIDDEN"));
// 100 years: Supabase has no "ban forever" value.
const BAN_FOREVER = "876000h";

async function loadProfile(id: string) {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("profiles")
    .select("id, role, is_active, customer_id, full_name")
    .eq("id", id)
    .maybeSingle();
  if (error) logger.error("users.load_profile_failed", error);
  return data;
}

export async function createUserAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const auth = await authorizeAction(["admin"], { mfa: true });
  if (!auth.ok) return FORBIDDEN;

  const parsed = createUserSchema.safeParse(formDataToObject(formData));
  if (!parsed.success) {
    return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error) };
  }
  const { email, fullName, role, customerId } = parsed.data;

  const admin = createAdminClient();
  if (customerId) {
    const { data: customer } = await admin
      .from("customers")
      .select("id")
      .eq("id", customerId)
      .eq("is_active", true)
      .maybeSingle();
    if (!customer) {
      return {
        ok: false,
        fieldErrors: {
          customerId: "ไม่พบเจ้าของสินค้านี้ หรือถูกปิดใช้งานอยู่",
        },
      };
    }
  }

  const tempPassword = generateTempPassword();
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password: tempPassword,
    email_confirm: true,
    app_metadata: {
      role,
      full_name: fullName,
      ...(customerId ? { customer_id: customerId } : {}),
    },
  });
  if (error || !data.user) {
    if (error?.code === "email_exists") {
      return {
        ok: false,
        fieldErrors: { email: actionError("EMAIL_EXISTS").message },
      };
    }
    logger.error("users.create_failed", error);
    return failureFrom(actionError("UNKNOWN"));
  }

  // The profile is created by a database trigger from app_metadata. If it did not appear the
  // user would have no access at all, so say so instead of reporting success.
  const profile = await loadProfile(data.user.id);
  if (!profile) {
    logger.error("users.profile_missing_after_create", {
      message: "profile trigger did not create a profile",
    });
    return failureFrom(actionError("UNKNOWN"));
  }

  await logAdminAction("USER_CREATED", "profiles", data.user.id, {
    role,
    customer_id: customerId ?? null,
  });

  revalidatePath("/admin/users");
  // The temporary password goes back to this page once and is never logged or stored.
  return {
    ok: true,
    message: "สร้างผู้ใช้เรียบร้อย",
    data: { email, tempPassword },
  };
}

export async function updateUserAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const auth = await authorizeAction(["admin"], { mfa: true });
  if (!auth.ok) return FORBIDDEN;

  const parsed = updateUserSchema.safeParse(formDataToObject(formData));
  if (!parsed.success) {
    return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error) };
  }
  const { id, fullName, role, customerId } = parsed.data;

  const target = await loadProfile(id);
  if (!target) return failureFrom(actionError("NOT_FOUND"));
  if (id === auth.data.id && role !== target.role) {
    return failureFrom(actionError("SELF_CHANGE_FORBIDDEN"));
  }

  const admin = createAdminClient();
  // The database refuses to demote the last active admin (LAST_ADMIN).
  const { error } = await admin
    .from("profiles")
    .update({ full_name: fullName, role, customer_id: customerId })
    .eq("id", id);
  if (error) return failureFrom(toActionError(error));

  const { error: metadataError } = await admin.auth.admin.updateUserById(id, {
    app_metadata: {
      role,
      full_name: fullName,
      customer_id: customerId,
    },
  });
  if (metadataError) {
    logger.error("users.metadata_update_failed", metadataError);
    return failureFrom(actionError("UNKNOWN"));
  }

  await logAdminAction("USER_UPDATED", "profiles", id, {
    role_before: target.role,
    role_after: role,
    customer_id: customerId,
  });

  revalidatePath("/admin/users");
  revalidatePath(`/admin/users/${id}`);
  return { ok: true, message: "บันทึกเรียบร้อย" };
}

async function setActive(id: string, active: boolean): Promise<FormState> {
  const admin = createAdminClient();
  const { error } = await admin
    .from("profiles")
    .update({ is_active: active })
    .eq("id", id);
  if (error) return failureFrom(toActionError(error));

  // Banning ends the user's sessions at their next refresh and blocks new logins.
  const { error: banError } = await admin.auth.admin.updateUserById(id, {
    ban_duration: active ? "none" : BAN_FOREVER,
  });
  if (banError) {
    // The profile is already changed, which is the safe direction: a deactivated user has no
    // access even with a live session. Tell the admin to retry the session part.
    logger.error("users.ban_update_failed", banError);
    await logAdminAction(
      active ? "USER_REACTIVATED_PARTIAL" : "USER_DEACTIVATED_PARTIAL",
      "profiles",
      id,
    );
    revalidatePath("/admin/users");
    revalidatePath(`/admin/users/${id}`);
    return failureFrom(actionError("USER_SESSION_UPDATE_FAILED"));
  }

  await logAdminAction(
    active ? "USER_REACTIVATED" : "USER_DEACTIVATED",
    "profiles",
    id,
  );

  revalidatePath("/admin/users");
  revalidatePath(`/admin/users/${id}`);
  return {
    ok: true,
    message: active ? "เปิดใช้งานผู้ใช้แล้ว" : "ปิดใช้งานผู้ใช้แล้ว",
  };
}

export async function deactivateUserAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const auth = await authorizeAction(["admin"], { mfa: true });
  if (!auth.ok) return FORBIDDEN;

  const parsed = userIdSchema.safeParse(formDataToObject(formData));
  if (!parsed.success) return failureFrom(actionError("VALIDATION_FAILED"));
  if (parsed.data.id === auth.data.id) {
    return failureFrom(actionError("SELF_CHANGE_FORBIDDEN"));
  }
  if (!(await loadProfile(parsed.data.id))) {
    return failureFrom(actionError("NOT_FOUND"));
  }
  return setActive(parsed.data.id, false);
}

export async function reactivateUserAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const auth = await authorizeAction(["admin"], { mfa: true });
  if (!auth.ok) return FORBIDDEN;

  const parsed = userIdSchema.safeParse(formDataToObject(formData));
  if (!parsed.success) return failureFrom(actionError("VALIDATION_FAILED"));
  if (!(await loadProfile(parsed.data.id))) {
    return failureFrom(actionError("NOT_FOUND"));
  }
  return setActive(parsed.data.id, true);
}

export async function resetPasswordAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const auth = await authorizeAction(["admin"], { mfa: true });
  if (!auth.ok) return FORBIDDEN;

  const parsed = userIdSchema.safeParse(formDataToObject(formData));
  if (!parsed.success) return failureFrom(actionError("VALIDATION_FAILED"));
  const { id } = parsed.data;
  if (!(await loadProfile(id))) return failureFrom(actionError("NOT_FOUND"));

  const admin = createAdminClient();
  const tempPassword = generateTempPassword();
  const { error } = await admin.auth.admin.updateUserById(id, {
    password: tempPassword,
  });
  if (error) {
    logger.error("users.reset_password_failed", error);
    return failureFrom(actionError("UNKNOWN"));
  }

  const { error: flagError } = await admin
    .from("profiles")
    .update({ must_change_password: true })
    .eq("id", id);
  if (flagError) return failureFrom(toActionError(flagError));

  // Never put the temporary password in the audit detail.
  await logAdminAction("USER_PASSWORD_RESET", "profiles", id);

  revalidatePath(`/admin/users/${id}`);
  return {
    ok: true,
    message: "ตั้งรหัสผ่านชั่วคราวใหม่แล้ว",
    data: { tempPassword },
  };
}
