import type { Metadata } from "next";
import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { SettingsForm } from "@/features/settings/components/settings-form";
import { logger } from "@/lib/logger";
import { createGuardedClient } from "@/lib/auth";

export const metadata: Metadata = { title: "ตั้งค่า · Pinnacle Express" };

async function Settings() {
  const supabase = await createGuardedClient(["admin"], { mfa: true });
  const { data, error } = await supabase
    .from("app_settings")
    .select("key, value")
    .in("key", ["adjust_admin_threshold", "serial_default_new_products"]);
  if (error) logger.error("settings.read_failed", error);

  const byKey = new Map((data ?? []).map((row) => [row.key, row.value]));
  const threshold = byKey.get("adjust_admin_threshold");
  const serial = byKey.get("serial_default_new_products");

  return (
    <SettingsForm
      adjustAdminThreshold={typeof threshold === "number" ? threshold : 10}
      serialDefaultNewProducts={serial === true}
    />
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
