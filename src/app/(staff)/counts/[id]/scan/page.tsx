import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { CountScan } from "@/features/counts/components/count-scan";
import { loadCountHeader } from "@/features/counts/queries";
import { requireRole } from "@/lib/auth";
import { uuid } from "@/lib/zod-helpers";

export const metadata: Metadata = { title: "นับสต็อก · Pinnacle Express" };

async function Scan({
  params,
}: {
  params: PageProps<"/counts/[id]/scan">["params"];
}) {
  await connection();
  const { id } = await params;
  if (!uuid.safeParse(id).success) notFound();
  await requireRole(["admin", "staff"]);
  const header = await loadCountHeader(id);
  if (!header) notFound();
  return (
    <CountScan
      count={{
        id: header.id,
        countNo: header.countNo,
        warehouseId: header.warehouseId,
        blind: header.blind,
        open: header.status === "open",
      }}
    />
  );
}

export default function CountScanPage(props: PageProps<"/counts/[id]/scan">) {
  return (
    <>
      <PageHeader title="นับสต็อก" backHref="/counts" backLabel="ใบนับสต็อก" />
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <Scan params={props.params} />
      </Suspense>
    </>
  );
}
