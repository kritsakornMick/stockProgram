import type { Metadata } from "next";
import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { listCustomerOptions } from "@/features/customers/queries";
import { ScanLookup } from "@/features/stock/components/scan-lookup";

export const metadata: Metadata = { title: "สแกน · Pinnacle Express" };

async function Lookup() {
  const customers = await listCustomerOptions();
  return <ScanLookup customers={customers} />;
}

export default function ScanPage() {
  return (
    <>
      <PageHeader title="สแกน" />
      <Suspense fallback={<Skeleton className="h-64 w-full" />}>
        <Lookup />
      </Suspense>
    </>
  );
}
