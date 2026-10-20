import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import {
  PortalListSkeleton,
  TabsSkeleton,
} from "@/features/portal/components/portal-skeleton";
import { PortalTabs } from "@/features/portal/components/portal-tabs";
import { ShipmentLinesReport } from "@/features/shipments/components/shipment-lines-report";
import { getFeatures } from "@/lib/features.server";
import type { RawParams } from "@/lib/search-params";

export const metadata = { title: "รายงานรับ-ส่งสินค้า · Pinnacle Express" };

// The portal tabs need the feature switches (the orders and returns tabs).
async function Tabs() {
  const features = await getFeatures();
  return (
    <PortalTabs
      active="shipment-lines"
      showOrders={features.orders}
      showConsumers={features.consumers}
      className="mb-4"
    />
  );
}

export default function PortalShipmentLinesPage({
  searchParams,
}: {
  searchParams: Promise<RawParams>;
}) {
  return (
    <>
      <PageHeader title="รายงานรับ-ส่งสินค้า" />
      <Suspense
        fallback={
          <div className="mb-4">
            <TabsSkeleton />
          </div>
        }
      >
        <Tabs />
      </Suspense>
      <Suspense fallback={<PortalListSkeleton />}>
        <ShipmentLinesReport searchParams={searchParams} portal />
      </Suspense>
    </>
  );
}
