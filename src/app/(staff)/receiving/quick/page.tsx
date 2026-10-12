import type { Metadata } from "next";
import { Suspense } from "react";

import { HubTabs, RECEIVING_HUB_TABS } from "@/components/hub-tabs";
import { PageHeader } from "@/components/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { listCustomerOptions } from "@/features/customers/queries";
import { QuickReceive } from "@/features/stock/components/quick-receive";
import { listWarehouseOptions } from "@/features/stock/queries";
import { textParam } from "@/lib/search-params";

export const metadata: Metadata = {
  title: "รับสินค้าด่วน · Pinnacle Express",
};

async function Quick({ code }: { code: string }) {
  const [customers, warehouses] = await Promise.all([
    listCustomerOptions(),
    listWarehouseOptions(),
  ]);
  return (
    <QuickReceive
      warehouses={warehouses}
      customers={customers}
      initialCode={code || undefined}
    />
  );
}

async function QuickFromParams({
  searchParams,
}: {
  searchParams: PageProps<"/receiving/quick">["searchParams"];
}) {
  return <Quick code={textParam((await searchParams).code)} />;
}

export default function QuickReceivePage(props: PageProps<"/receiving/quick">) {
  return (
    <>
      <PageHeader title="รับสินค้า" />
      <HubTabs tabs={RECEIVING_HUB_TABS} active="receive" label="รับสินค้า" />
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <QuickFromParams searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}
