import { Undo2Icon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";

import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { conditionLabel, returnReasonLabel } from "@/features/orders/labels";
import { PortalNav } from "@/features/portal/components/portal-nav";
import { createGuardedClient } from "@/lib/auth";
import { formatDateTime } from "@/lib/dates";
import { logger } from "@/lib/logger";

export const metadata: Metadata = { title: "รับคืนของฉัน · Pinnacle Express" };

// The merchant's returns: goods that came back to the warehouse, with their condition. Row-level
// security shows only the merchant's own; nothing says where in the warehouse the goods went.
async function Returns() {
  await connection();
  const supabase = await createGuardedClient(["customer"]);
  const { data, error } = await supabase
    .from("returns")
    .select(
      "id, return_no, reason, received_at, carrier_tracking_no, order_id, orders(order_no), return_items(id, qty, condition, products(sku, name))",
    )
    .order("received_at", { ascending: false })
    .limit(100);
  if (error) {
    logger.error("portal.returns_failed", error);
    return (
      <EmptyState
        icon={Undo2Icon}
        title="โหลดรายการรับคืนไม่สำเร็จ กรุณาลองใหม่อีกครั้ง"
      />
    );
  }
  if (data.length === 0) {
    return <EmptyState icon={Undo2Icon} title="ยังไม่มีสินค้าที่รับคืน" />;
  }
  return (
    <ul className="flex flex-col gap-4" data-testid="portal-returns">
      {data.map((row) => (
        <li
          key={row.id}
          data-testid="portal-return"
          className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="font-mono text-lg font-semibold">{row.return_no}</p>
            <p className="text-base text-muted-foreground">
              {formatDateTime(row.received_at)} ·{" "}
              {returnReasonLabel(row.reason)}
            </p>
          </div>
          <p className="text-base">
            ออเดอร์:{" "}
            {row.order_id && row.orders ? (
              <Link
                href={`/portal/orders/${row.order_id}`}
                className="font-mono font-semibold text-info hover:underline"
              >
                {row.orders.order_no}
              </Link>
            ) : (
              "ไม่ได้อ้างอิงออเดอร์"
            )}
            {row.carrier_tracking_no ? (
              <>
                {" · เลขพัสดุ "}
                <span className="font-mono">{row.carrier_tracking_no}</span>
              </>
            ) : null}
          </p>
          <ul className="flex flex-col gap-1">
            {row.return_items.map((item) => (
              <li
                key={item.id}
                className="flex items-center justify-between gap-3 text-base"
              >
                <span className="min-w-0 truncate">
                  <span className="font-mono font-semibold">
                    {item.products?.sku}
                  </span>{" "}
                  {item.products?.name}
                </span>
                <span className="whitespace-nowrap tabular-nums">
                  {item.qty.toLocaleString("th-TH")} ·{" "}
                  {conditionLabel(item.condition)}
                </span>
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}

export default function PortalReturnsPage() {
  return (
    <>
      <PageHeader title="รับคืนของฉัน" />
      <PortalNav active="returns" />
      <Suspense fallback={<Skeleton className="h-64 w-full" />}>
        <Returns />
      </Suspense>
    </>
  );
}
