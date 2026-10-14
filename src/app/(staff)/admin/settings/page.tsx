import type { Metadata } from "next";
import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { BillingSettings } from "@/features/billing/components/billing-settings";
import { loadBillingSettings } from "@/features/billing/queries";
import { AdminMfaForm } from "@/features/settings/components/admin-mfa-form";
import { DbSizeCard } from "@/features/settings/components/db-size-card";
import { FeaturesForm } from "@/features/settings/components/features-form";
import { SettingsForm } from "@/features/settings/components/settings-form";
import { parseFeatures } from "@/lib/features";
import { logger } from "@/lib/logger";
import { createGuardedClient } from "@/lib/auth";
import { rpc } from "@/lib/db/rpc";

export const metadata: Metadata = { title: "ตั้งค่า · Pinnacle Express" };

async function Settings() {
  const supabase = await createGuardedClient(["admin"], { mfa: true });
  const { data, error } = await supabase
    .from("app_settings")
    .select("key, value")
    .in("key", [
      "adjust_admin_threshold",
      "serial_default_new_products",
      "feature_lots",
      "feature_serials",
      "feature_invoice_receiving",
      "feature_portal",
      "feature_orders",
      "feature_counts",
      "feature_billing",
      "feature_pack_sizes",
      "feature_advanced_tools",
      "admin_mfa_required",
    ]);
  if (error) logger.error("settings.read_failed", error);

  const { data: size, error: sizeError } = await rpc(
    supabase,
    "admin_db_size",
    {},
  );
  if (sizeError) logger.error("settings.db_size_failed", sizeError);

  const byKey = new Map((data ?? []).map((row) => [row.key, row.value]));
  const threshold = byKey.get("adjust_admin_threshold");
  const serial = byKey.get("serial_default_new_products");

  const features = parseFeatures({
    lots: byKey.get("feature_lots") ?? true,
    serials: byKey.get("feature_serials") ?? true,
    invoice_receiving: byKey.get("feature_invoice_receiving") ?? true,
    portal: byKey.get("feature_portal") ?? true,
    orders: byKey.get("feature_orders") ?? true,
    counts: byKey.get("feature_counts") ?? true,
    billing: byKey.get("feature_billing") ?? true,
    pack_sizes: byKey.get("feature_pack_sizes") ?? true,
    advanced_tools: byKey.get("feature_advanced_tools") ?? true,
  });

  const billing = features.billing ? await loadBillingSettings() : null;

  return (
    <div className="flex flex-col gap-10">
      <SettingsForm
        adjustAdminThreshold={typeof threshold === "number" ? threshold : 10}
        serialDefaultNewProducts={serial === true}
      />
      <FeaturesForm features={features} />
      <AdminMfaForm required={byKey.get("admin_mfa_required") !== false} />
      {billing ? (
        <BillingSettings vatRate={billing.vatRate} profile={billing.profile} />
      ) : null}
      <DbSizeCard usedBytes={typeof size === "number" ? size : null} />
    </div>
  );
}

export default function SettingsPage() {
  return (
    <>
      <PageHeader title="ตั้งค่า" />
      <Suspense fallback={<Skeleton className="h-64 w-full max-w-xl" />}>
        <Settings />
      </Suspense>
    </>
  );
}
