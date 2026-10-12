import type { Metadata } from "next";
import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { listCustomerOptions } from "@/features/customers/queries";
import { loadReturnableAction } from "@/features/orders/actions";
import { ReturnForm } from "@/features/orders/components/return-form";
import { loadOrder } from "@/features/orders/queries";
import { listWarehouseOptions } from "@/features/stock/queries";
import { uuidParam } from "@/lib/search-params";

export const metadata: Metadata = { title: "รับคืน · Pinnacle Express" };

async function NewReturn({
  searchParams,
}: {
  searchParams: PageProps<"/returns/new">["searchParams"];
}) {
  const orderId = uuidParam((await searchParams).order);
  const [customers, warehouses] = await Promise.all([
    listCustomerOptions(),
    listWarehouseOptions(),
  ]);
  // An order opened from its page: the lookup finds it by its id through its QR code.
  let initial = null;
  if (orderId) {
    const loaded = await loadOrder(orderId);
    if (loaded) {
      const result = await loadReturnableAction({ code: loaded.order.qrCode });
      initial =
        result.ok && result.data?.status === "shipped" ? result.data : null;
    }
  }
  return (
    <ReturnForm
      customers={customers}
      warehouses={warehouses}
      initialOrder={initial}
    />
  );
}

export default function NewReturnPage(props: PageProps<"/returns/new">) {
  return (
    <>
      <PageHeader title="รับคืนสินค้า" backHref="/returns" backLabel="รับคืน" />
      <Suspense fallback={<Skeleton className="h-96 w-full max-w-4xl" />}>
        <NewReturn searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}
