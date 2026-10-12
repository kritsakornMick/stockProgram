import type { Metadata } from "next";
import { Suspense } from "react";

import { HubTabs, SALES_HUB_TABS } from "@/components/hub-tabs";
import { PageHeader } from "@/components/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { ShipStation } from "@/features/orders/components/order-stations";
import { requireRole } from "@/lib/auth";
import { textParam } from "@/lib/search-params";

export const metadata: Metadata = { title: "จัดส่งสินค้า · Pinnacle Express" };

async function Ship({
  searchParams,
}: {
  searchParams: PageProps<"/ship">["searchParams"];
}) {
  await requireRole(["admin", "staff"]);
  const code = textParam((await searchParams).code, 100);
  return <ShipStation initialCode={code || undefined} />;
}

export default function ShipPage(props: PageProps<"/ship">) {
  return (
    <>
      <PageHeader title="แพ็ก/ส่ง" />
      <HubTabs tabs={SALES_HUB_TABS} active="pack" label="เบิก/ขาย" />
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <Ship searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}
