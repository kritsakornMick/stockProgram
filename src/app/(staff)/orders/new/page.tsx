import type { Metadata } from "next";
import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { listCustomerOptions } from "@/features/customers/queries";
import { OrderForm } from "@/features/orders/components/order-form";
import { listWarehouseOptions } from "@/features/stock/queries";
import { uuidParam } from "@/lib/search-params";

export const metadata: Metadata = { title: "สร้างออเดอร์ · Pinnacle Express" };

async function NewOrder({
  searchParams,
}: {
  searchParams: PageProps<"/orders/new">["searchParams"];
}) {
  const customer = uuidParam((await searchParams).customer);
  const [customers, warehouses] = await Promise.all([
    listCustomerOptions(),
    listWarehouseOptions(),
  ]);
  return (
    <OrderForm
      customers={customers}
      warehouses={warehouses}
      defaultCustomerId={customer}
    />
  );
}

export default function NewOrderPage(props: PageProps<"/orders/new">) {
  return (
    <>
      <PageHeader title="สร้างออเดอร์" backHref="/orders" backLabel="ออเดอร์" />
      <Suspense fallback={<Skeleton className="h-96 w-full max-w-4xl" />}>
        <NewOrder searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}
