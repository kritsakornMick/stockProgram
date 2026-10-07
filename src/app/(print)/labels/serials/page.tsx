import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { Skeleton } from "@/components/ui/skeleton";
import { LabelSheet } from "@/features/labels/components/label-sheet";
import { PrintToolbar } from "@/features/labels/components/print-toolbar";
import {
  LABEL_PRESETS,
  type LabelData,
  type LabelPresetKey,
  presetSchema,
} from "@/features/labels/presets";
import { createGuardedClient } from "@/lib/auth";
import { logger } from "@/lib/logger";
import { one } from "@/lib/search-params";

export const metadata: Metadata = {
  title: "พิมพ์ฉลาก Serial · Pinnacle Express",
};

// Serial numbers from the URL (comma separated): at most 200, plain characters only.
function parseNumbers(value: string): string[] {
  const numbers = value
    .split(",")
    .map((item) => item.trim())
    .filter((item) => /^[A-Za-z0-9._-]{1,100}$/.test(item));
  return [...new Set(numbers)].slice(0, 200);
}

async function SerialLabels({
  searchParams,
}: {
  searchParams: PageProps<"/labels/serials">["searchParams"];
}) {
  const params = await searchParams;
  const numbers = parseNumbers(one(params.numbers));
  if (numbers.length === 0) notFound();
  const presetKey: LabelPresetKey = presetSchema.parse(
    one(params.preset) || "40x25",
  );

  const supabase = await createGuardedClient(["admin", "staff"]);
  const { data, error } = await supabase
    .from("serials")
    .select("serial_no, products(sku)")
    .in("serial_no", numbers)
    .limit(200);
  if (error) logger.error("labels.serials_failed", error);
  if (!data || data.length === 0) notFound();

  const byNumber = new Map(data.map((row) => [row.serial_no, row]));
  const labels: LabelData[] = numbers.flatMap((serial) => {
    const row = byNumber.get(serial);
    return row
      ? [
          {
            kind: "serial" as const,
            qr: serial,
            serial,
            sku: row.products?.sku ?? "",
          },
        ]
      : [];
  });

  const base = (preset: LabelPresetKey) =>
    `/labels/serials?numbers=${numbers.join(",")}&preset=${preset}`;
  const presetHref = Object.fromEntries(
    Object.keys(LABEL_PRESETS).map((key) => [key, base(key as LabelPresetKey)]),
  ) as Record<LabelPresetKey, string>;

  return (
    <>
      <PrintToolbar
        current={presetKey}
        presetHref={presetHref}
        count={labels.length}
        backHref="/serials"
      />
      <LabelSheet labels={labels} preset={LABEL_PRESETS[presetKey]} />
    </>
  );
}

export default function SerialLabelsPage(props: PageProps<"/labels/serials">) {
  return (
    <Suspense fallback={<Skeleton className="m-4 h-64 w-96" />}>
      <SerialLabels searchParams={props.searchParams} />
    </Suspense>
  );
}
