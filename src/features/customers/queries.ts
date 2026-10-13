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

export type CustomerTrackingOption = CustomerOption & {
  defaultTrackLots: boolean;
  defaultTrackExpiry: boolean;
  // null = the app setting serial_default_new_products decides
  defaultTrackSerial: boolean | null;
};

// Customers with the tracking defaults their new products get, for the "new product" screens.
export async function listCustomerTrackingOptions(): Promise<
  CustomerTrackingOption[]
> {
  const supabase = await createGuardedClient(["admin", "staff"]);
  const { data, error } = await supabase
    .from("customers")
    .select(
      "id, code, name, default_track_lots, default_track_expiry, default_track_serial",
    )
    .eq("is_active", true)
    .order("code");
  if (error) logger.error("customers.tracking_options_failed", error);
  return (data ?? []).map((row) => ({
    id: row.id,
    code: row.code,
    name: row.name,
    defaultTrackLots: row.default_track_lots,
    defaultTrackExpiry: row.default_track_expiry,
    defaultTrackSerial: row.default_track_serial,
  }));
}

// The app setting that decides serial tracking for customers without their own default.
export async function getSerialDefaultSetting(): Promise<boolean> {
  const supabase = await createGuardedClient(["admin", "staff"]);
  const { data, error } = await supabase
    .from("app_settings")
    .select("value")
    .eq("key", "serial_default_new_products")
    .maybeSingle();
  if (error) logger.error("settings.serial_default_failed", error);
  return data?.value === true;
}
