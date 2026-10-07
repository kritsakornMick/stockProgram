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
  idListSchema,
  presetSchema,
  type LabelData,
  type LabelPresetKey,
} from "@/features/labels/presets";
import { logger } from "@/lib/logger";
import { createGuardedClient } from "@/lib/auth";

export const metadata: Metadata = {
  title: "พิมพ์ฉลากสินค้า · Pinnacle Express",
};

function one(value: string | string[] | undefined): string {
  return typeof value === "string" ? value : "";
}

async function ProductLabels({
  searchParams,
}: {
  searchParams: PageProps<"/labels/products">["searchParams"];
}) {
  const params = await searchParams;
  const ids = idListSchema.safeParse(one(params.ids));
  if (!ids.success) notFound();
  const presetKey: LabelPresetKey = presetSchema.parse(one(params.preset));
  const copies = copiesSchema.parse(one(params.copies));

  const supabase = await createGuardedClient(["admin", "staff"]);
  const { data, error } = await supabase
    .from("products")
    .select("id, sku, name, qr_code, customers(code)")
    .in("id", ids.data);
  if (error) {
    logger.error("labels.products_failed", error);
    notFound();
  }

  const byId = new Map(data.map((row) => [row.id, row]));
  const labels: LabelData[] = [];
  for (const id of ids.data) {
    const row = byId.get(id);
    if (!row) continue;
    for (let copy = 0; copy < copies && labels.length < MAX_LABELS; copy++) {
      labels.push({
        kind: "product",
        qr: row.qr_code,
        sku: row.sku,
        name: row.name,
        customerCode: row.customers?.code ?? "",
      });
    }
  }
  if (labels.length === 0) notFound();

  const base = (preset: LabelPresetKey) =>
    `/labels/products?ids=${ids.data.join(",")}&copies=${copies}&preset=${preset}`;
  const presetHref = Object.fromEntries(
    Object.keys(LABEL_PRESETS).map((key) => [key, base(key as LabelPresetKey)]),
  ) as Record<LabelPresetKey, string>;

  return (
    <>
      <PrintToolbar
        current={presetKey}
        presetHref={presetHref}
        count={labels.length}
        backHref="/products"
      />
      <LabelSheet labels={labels} preset={LABEL_PRESETS[presetKey]} />
    </>
  );
}

export default function ProductLabelsPage(
  props: PageProps<"/labels/products">,
) {
  return (
    <Suspense fallback={<Skeleton className="m-4 h-64 w-96" />}>
      <ProductLabels searchParams={props.searchParams} />
    </Suspense>
  );
}
