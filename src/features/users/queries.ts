import "server-only";

import type { User } from "@supabase/supabase-js";
import { cache } from "react";

import type { AppRole } from "@/lib/access";
import { authorizeAction } from "@/lib/auth";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export type UserRow = {
  id: string;
  email: string;
  fullName: string;
  role: AppRole;
  customerId: string | null;
  customerCode: string | null;
  isActive: boolean;
  mfaEnrolled: boolean;
  lastSignInAt: string | null;
};

export type CustomerOption = { id: string; code: string; name: string };

// Only called from admin pages (the layout enforces requireRole(["admin"], { mfa: true })).
// Auth data (email, last sign-in, MFA factors) exists only in Supabase Auth, which only the
// secret-key client can list, so the admin client is needed here. Profiles come from the same
// listing's ids through the user-scoped client, so RLS still applies to them.
export const listUsers = cache(async (): Promise<UserRow[]> => {
  // Defence in depth: the admin client below bypasses RLS, so re-check the caller here too.
  const auth = await authorizeAction(["admin"], { mfa: true });
  if (!auth.ok) return [];

  const admin = createAdminClient();
  const supabase = await createClient();

  const authUsers: User[] = [];
  for (let page = 1; page <= 20; page++) {
    const { data, error } = await admin.auth.admin.listUsers({
      page,
      perPage: 200,
    });
    if (error) {
      logger.error("users.list_auth_failed", error);
      break;
    }
    authUsers.push(...data.users);
    if (data.users.length < 200) break;
  }

  const [{ data: profiles, error: profileError }, { data: customers }] =
    await Promise.all([
      supabase
        .from("profiles")
        .select("id, role, customer_id, full_name, is_active"),
      supabase.from("customers").select("id, code"),
    ]);
  if (profileError) logger.error("users.list_profiles_failed", profileError);

  const authById = new Map(authUsers.map((user) => [user.id, user]));
  const codeById = new Map((customers ?? []).map((c) => [c.id, c.code]));

  return (profiles ?? [])
    .map((profile) => {
      const authUser = authById.get(profile.id);
      return {
        id: profile.id,
        email: authUser?.email ?? "",
        fullName: profile.full_name,
        role: profile.role,
        customerId: profile.customer_id,
        customerCode: profile.customer_id
          ? (codeById.get(profile.customer_id) ?? null)
          : null,
        isActive: profile.is_active,
        mfaEnrolled: (authUser?.factors ?? []).some(
          (factor) => factor.status === "verified",
        ),
        lastSignInAt: authUser?.last_sign_in_at ?? null,
      } satisfies UserRow;
    })
    .sort((a, b) => a.email.localeCompare(b.email));
});

export async function getUser(id: string): Promise<UserRow | null> {
  const users = await listUsers();
  return users.find((user) => user.id === id) ?? null;
}

export async function listCustomerOptions(): Promise<CustomerOption[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("customers")
    .select("id, code, name")
    .eq("is_active", true)
    .order("code");
  if (error) logger.error("customers.options_failed", error);
  return data ?? [];
}
