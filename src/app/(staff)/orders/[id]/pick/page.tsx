import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";

import { LiveRefresh } from "@/components/live-refresh";
import { PageHeader } from "@/components/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { PickScreen } from "@/features/orders/components/pick-screen";
import { loadOrder, loadPickSuggestions } from "@/features/orders/queries";
import { requireRole } from "@/lib/auth";
import { bangkokDateString } from "@/lib/report-dates";
import { uuid } from "@/lib/zod-helpers";

export const metadata: Metadata = { title: "หยิบสินค้า · Pinnacle Express" };

async function Pick({
  params,
}: {
  params: PageProps<"/orders/[id]/pick">["params"];
}) {
  await connection();
  const { id } = await params;
  if (!uuid.safeParse(id).success) notFound();
  const user = await requireRole(["admin", "staff"]);
  const loaded = await loadOrder(id);
  if (!loaded) notFound();
  const suggestions = await loadPickSuggestions(id);
  const { order, items } = loaded;
  return (
    <>
      <LiveRefresh
        liveKey={`pick-${id}`}
        subscriptions={[{ table: "orders", filter: `id=eq.${id}` }]}
        className="mb-3"
      />
      <PickScreen
        order={{
          id: order.id,
          orderNo: order.orderNo,
          customerId: order.customerId,
          customerCode: order.customerCode,
          warehouseId: order.warehouseId,
          status: order.status,
          qrCode: order.qrCode,
        }}
        items={items}
        suggestions={suggestions}
        today={bangkokDateString()}
        canOverrideExpired={user.role === "admin" && user.aal === "aal2"}
      />
    </>
  );
}

export default function PickPage(props: PageProps<"/orders/[id]/pick">) {
  return (
    <>
      <PageHeader title="หยิบสินค้า" backHref="/orders" backLabel="ออเดอร์" />
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <Pick params={props.params} />
      </Suspense>
    </>
  );
}
