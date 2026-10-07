import "server-only";

import { logger } from "@/lib/logger";
import { createGuardedClient } from "@/lib/auth";

export type CustomerOption = { id: string; code: string; name: string };

// Customers for a select box. RLS decides what the caller may see (staff and admin: all).
export async function listCustomerOptions(
  options: { activeOnly?: boolean } = {},
): Promise<CustomerOption[]> {
  const { activeOnly = true } = options;
  const supabase = await createGuardedClient(["admin", "staff"]);
  let query = supabase.from("customers").select("id, code, name").order("code");
  if (activeOnly) query = query.eq("is_active", true);
  const { data, error } = await query;
  if (error) logger.error("customers.options_failed", error);
  return data ?? [];
}
