import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { Skeleton } from "@/components/ui/skeleton";
import { LabelSheet } from "@/features/labels/components/label-sheet";
import { PrintToolbar } from "@/features/labels/components/print-toolbar";
import {
  LABEL_PRESETS,
  MAX_LABELS,
  copiesSchema,
  presetSchema,
  type LabelData,
  type LabelPresetKey,
} from "@/features/labels/presets";
import { logger } from "@/lib/logger";
import { createGuardedClient } from "@/lib/auth";
import { uuid } from "@/lib/zod-helpers";

export const metadata: Metadata = {
  title: "พิมพ์ฉลากตำแหน่ง · Pinnacle Express",
};

function one(value: string | string[] | undefined): string {
  return typeof value === "string" ? value : "";
}

async function LocationLabels({
  searchParams,
}: {
  searchParams: PageProps<"/labels/locations">["searchParams"];
}) {
  const params = await searchParams;
  const warehouseId = one(params.warehouse);
  if (!uuid.safeParse(warehouseId).success) notFound();
  const presetKey: LabelPresetKey = presetSchema.parse(one(params.preset));
  const copies = copiesSchema.parse(one(params.copies));

  const supabase = await createGuardedClient(["admin", "staff"]);
  const [{ data: warehouse }, { data: locations, error }] = await Promise.all([
    supabase
      .from("warehouses")
      .select("code")
      .eq("id", warehouseId)
      .maybeSingle(),
    supabase
      .from("locations")
      .select("code, qr_code")
      .eq("warehouse_id", warehouseId)
      .eq("is_active", true)
      .order("code")
      .limit(MAX_LABELS),
  ]);
  if (error) logger.error("labels.locations_failed", error);
  if (!warehouse || !locations || locations.length === 0) notFound();

  const labels: LabelData[] = [];
  for (const location of locations) {
    for (let copy = 0; copy < copies && labels.length < MAX_LABELS; copy++) {
      labels.push({
        kind: "location",
        qr: location.qr_code,
        code: location.code,
        warehouseCode: warehouse.code,
      });
    }
  }

  const presetHref = Object.fromEntries(
    Object.keys(LABEL_PRESETS).map((key) => [
      key,
      `/labels/locations?warehouse=${warehouseId}&copies=${copies}&preset=${key}`,
    ]),
  ) as Record<LabelPresetKey, string>;

  return (
    <>
      <PrintToolbar
        current={presetKey}
        presetHref={presetHref}
        count={labels.length}
        backHref={`/admin/warehouses/${warehouseId}`}
      />
      <LabelSheet labels={labels} preset={LABEL_PRESETS[presetKey]} />
    </>
  );
}

export default function LocationLabelsPage(
  props: PageProps<"/labels/locations">,
) {
  return (
    <Suspense fallback={<Skeleton className="m-4 h-64 w-96" />}>
      <LocationLabels searchParams={props.searchParams} />
    </Suspense>
  );
}
