import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { ShipmentLinesReport } from "@/features/shipments/components/shipment-lines-report";
import type { RawParams } from "@/lib/search-params";
export const metadata = { title: "รายงานรับ-ส่งสินค้า · Pinnacle Express" };
export default function PortalShipmentLinesPage({
  searchParams,
}: {
  searchParams: Promise<RawParams>;
}) {
  return (
    <>
      <PageHeader
        title="รายงานรับ-ส่งสินค้า"
        backHref="/portal?tab=shipments"
        backLabel="รายการส่งของ"
      />
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <ShipmentLinesReport searchParams={searchParams} portal />
      </Suspense>
    </>
  );
}
