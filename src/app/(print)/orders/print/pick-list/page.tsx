import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";

import { DocumentSheet } from "@/components/document-sheet";
import { Skeleton } from "@/components/ui/skeleton";
import {
  loadOrder,
  loadOrderList,
  loadPickSuggestions,
} from "@/features/orders/queries";
import {
  allocatePickList,
  consolidateByLocation,
  type PickListLine,
} from "@/features/orders/pick-list";
import type { PickSuggestion } from "@/features/orders/types";
import { formatBbd, formatDateTime } from "@/lib/dates";
import { oneOf, textParam } from "@/lib/search-params";
import { uuid } from "@/lib/zod-helpers";

export const metadata: Metadata = { title: "ใบหยิบสินค้า · Pinnacle Express" };

const MAX_ORDERS = 50;

// The pick list (A4, black and white, a checkbox column): either the orders in ?ids=a,b,c or all
// the orders waiting to be picked (?pending=1, oldest deadline first, at most 50). ?mode=order
// groups the rows by order; ?mode=location (the default) adds the units of all orders up per
// location and sorts by location code, so one walk through the warehouse picks everything.
async function PickList({
  searchParams,
}: {
  searchParams: PageProps<"/orders/print/pick-list">["searchParams"];
}) {
  await connection();
  const raw = await searchParams;
  const mode = oneOf(raw.mode, ["location", "order"] as const, "location");
  const ids = textParam(raw.ids, 2000)
    .split(",")
    .map((id) => id.trim())
    .filter((id) => uuid.safeParse(id).success)
    .slice(0, MAX_ORDERS);

  let orderIds = ids;
  if (orderIds.length === 0 && textParam(raw.pending, 2) === "1") {
    const page = await loadOrderList({
      status: "pending",
      customerId: "",
      warehouseId: "",
      from: "",
      to: "",
      overdueOnly: false,
      q: "",
      after: "",
    });
    orderIds = page.rows
      .slice()
      .sort((a, b) => a.slaDueAt.localeCompare(b.slaDueAt))
      .slice(0, MAX_ORDERS)
      .map((row) => row.id);
  }

  const lines: PickListLine[] = [];
  const suggestions: PickSuggestion[] = [];
  const orders: {
    id: string;
    orderNo: string;
    customer: string;
    due: string;
  }[] = [];
  for (const id of orderIds) {
    const loaded = await loadOrder(id);
    if (!loaded || !["pending", "picking"].includes(loaded.order.status)) {
      continue;
    }
    orders.push({
      id,
      orderNo: loaded.order.orderNo,
      customer: loaded.order.customerCode,
      due: loaded.order.slaDueAt,
    });
    for (const item of loaded.items) {
      if (item.pickedQty < item.qty) {
        lines.push({
          orderId: id,
          orderNo: loaded.order.orderNo,
          orderItemId: item.id,
          productId: item.productId,
          sku: item.sku,
          productName: item.productName,
          remaining: item.qty - item.pickedQty,
        });
      }
    }
    suggestions.push(...(await loadPickSuggestions(id)));
  }
  const { rows, short } = allocatePickList(lines, suggestions);
  const byLocation = consolidateByLocation(rows);

  return (
    <DocumentSheet
      title="ใบหยิบสินค้า (Pick List)"
      documentNo={`${orders.length.toLocaleString("th-TH")} ออเดอร์`}
      backHref="/orders"
      fields={[
        {
          label: "พิมพ์เมื่อ",
          value: formatDateTime(new Date().toISOString()),
        },
        {
          label: "รูปแบบ",
          value: mode === "location" ? "รวมตามตำแหน่ง" : "แยกตามออเดอร์",
        },
      ]}
    >
      {orders.length === 0 ? (
        <p data-testid="pick-list-empty">ไม่มีออเดอร์ที่รอหยิบ</p>
      ) : mode === "location" ? (
        <table data-testid="pick-list">
          <thead>
            <tr>
              <th>หยิบ ✓</th>
              <th>ตำแหน่ง</th>
              <th>รหัสสินค้า</th>
              <th>ชื่อสินค้า</th>
              <th>ล็อต / BBD</th>
              <th>จำนวน</th>
              <th>ออเดอร์</th>
            </tr>
          </thead>
          <tbody>
            {byLocation.map((row) => (
              <tr key={`${row.locationCode}-${row.sku}-${row.lotNo ?? ""}`}>
                <td className="w-12" />
                <td className="font-mono font-bold">{row.locationCode}</td>
                <td className="font-mono">{row.sku}</td>
                <td>{row.productName}</td>
                <td>
                  {row.lotNo
                    ? `${row.lotNo}${row.expiryDate ? ` · ${formatBbd(row.expiryDate)}` : ""}`
                    : "-"}
                </td>
                <td className="text-right font-bold">
                  {row.qty.toLocaleString("th-TH")}
                </td>
                <td className="font-mono text-[9pt]">
                  {row.orders.join(", ")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        orders.map((order) => (
          <section key={order.id} className="mb-5 break-inside-avoid">
            <h2 className="mb-1 font-bold">
              ออเดอร์ <span className="font-mono">{order.orderNo}</span> ·{" "}
              {order.customer} · กำหนดส่ง {formatDateTime(order.due)}
            </h2>
            <table>
              <thead>
                <tr>
                  <th>หยิบ ✓</th>
                  <th>ตำแหน่ง</th>
                  <th>รหัสสินค้า</th>
                  <th>ชื่อสินค้า</th>
                  <th>ล็อต / BBD</th>
                  <th>จำนวน</th>
                </tr>
              </thead>
              <tbody>
                {rows
                  .filter((row) => row.orderId === order.id)
                  .map((row, index) => (
                    <tr key={`${row.sku}-${row.locationCode}-${index}`}>
                      <td className="w-12" />
                      <td className="font-mono font-bold">
                        {row.locationCode}
                      </td>
                      <td className="font-mono">{row.sku}</td>
                      <td>{row.productName}</td>
                      <td>
                        {row.lotNo
                          ? `${row.lotNo}${row.expiryDate ? ` · ${formatBbd(row.expiryDate)}` : ""}`
                          : "-"}
                      </td>
                      <td className="text-right font-bold">
                        {row.qty.toLocaleString("th-TH")}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </section>
        ))
      )}
      {short.length > 0 ? (
        <p className="mt-3 font-bold" data-testid="pick-list-short">
          สต็อกไม่พอสำหรับ:{" "}
          {short
            .map((line) => `${line.orderNo} ${line.sku} ขาด ${line.remaining}`)
            .join(" · ")}
        </p>
      ) : null}
    </DocumentSheet>
  );
}

export default function PickListPage(
  props: PageProps<"/orders/print/pick-list">,
) {
  return (
    <Suspense fallback={<Skeleton className="m-4 h-96 w-full max-w-3xl" />}>
      <PickList searchParams={props.searchParams} />
    </Suspense>
  );
}
