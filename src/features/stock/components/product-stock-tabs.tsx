import { connection } from "next/server";
import Link from "next/link";

import { EmptyState } from "@/components/empty-state";
import { ExportButton } from "@/components/export-button";
import { NativeSelect } from "@/components/form-controls";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { createGuardedClient } from "@/lib/auth";
import { formatBbd, formatDate, formatDateTime } from "@/lib/dates";
import { logger } from "@/lib/logger";
import {
  bangkokDateString,
  daysBetween,
  formatYmd,
  parseYmd,
} from "@/lib/report-dates";
import { dateParam, uuidParam, type RawParams } from "@/lib/search-params";
import { locationKindStatus, formatSignedQuantity } from "@/lib/status";
import { expiryState } from "@/lib/uom";
import { cn } from "@/lib/utils";
import { BoxesIcon } from "lucide-react";

export type ProductTab = "info" | "stock" | "card" | "cost";

export function productTabOf(value: string | string[] | undefined): ProductTab {
  return value === "stock" || value === "card" || value === "cost"
    ? value
    : "info";
}

// The simple flow shows three tabs; the Stock Card tab (still reachable with ?tab=card) is hidden.
export function ProductTabs({
  productId,
  current,
}: {
  productId: string;
  current: ProductTab;
}) {
  const tabs: [ProductTab, string, string][] = [
    ["info", "รายละเอียด", `/products/${productId}`],
    ["stock", "สต็อกตามตำแหน่ง", `/products/${productId}?tab=stock`],
    ["cost", "ต้นทุน", `/products/${productId}?tab=cost`],
  ];
  return (
    <nav aria-label="หัวข้อสินค้า" className="mb-6 flex flex-wrap gap-2">
      {tabs.map(([tab, label, href]) => (
        <Link
          key={tab}
          href={href}
          prefetch={false}
          aria-current={tab === current ? "page" : undefined}
          className={cn(
            "inline-flex min-h-11 items-center rounded-full border px-4 text-base font-semibold",
            tab === current
              ? "border-primary bg-primary text-primary-foreground"
              : "border-border bg-card hover:bg-muted",
          )}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}

// Stock of one product per location and lot.
export async function ProductStockTab({ productId }: { productId: string }) {
  const supabase = await createGuardedClient(["admin", "staff"]);
  const { data, error } = await supabase
    .from("v_stock_on_hand")
    .select(
      "stock_level_id, warehouse_code, location_code, location_kind, lot_no, expiry_date, days_to_expiry, on_hand, unit",
    )
    .eq("product_id", productId)
    .order("expiry_date", { ascending: true, nullsFirst: false })
    .order("location_code")
    .limit(500);
  if (error) {
    logger.error("product.stock_tab_failed", error);
    return (
      <EmptyState
        icon={BoxesIcon}
        title="โหลดสต็อกไม่สำเร็จ กรุณาลองใหม่อีกครั้ง"
      />
    );
  }
  if (data.length === 0) {
    return <EmptyState icon={BoxesIcon} title="สินค้านี้ยังไม่มีสต็อก" />;
  }
  const total = data.reduce((sum, row) => sum + (row.on_hand ?? 0), 0);
  return (
    <div className="flex flex-col gap-3">
      <p className="text-base">
        รวม{" "}
        <strong className="tabular-nums" data-testid="product-stock-total">
          {total.toLocaleString("th-TH")}
        </strong>{" "}
        {data[0]?.unit}
      </p>
      <div className="relative overflow-x-auto rounded-xl border border-border bg-card">
        <table
          className="w-full min-w-[36rem] text-left text-[14px]"
          data-testid="product-stock"
        >
          <caption className="sr-only">สต็อกตามตำแหน่ง</caption>
          <thead>
            <tr className="bg-muted text-[13px] font-semibold">
              <th scope="col" className="px-3 py-2.5">
                ตำแหน่ง
              </th>
              <th scope="col" className="px-3 py-2.5">
                เลขล็อต
              </th>
              <th scope="col" className="px-3 py-2.5">
                BBD
              </th>
              <th scope="col" className="px-3 py-2.5 text-right">
                คงเหลือ
              </th>
            </tr>
          </thead>
          <tbody>
            {data.map((row) => {
              const state = expiryState(row.days_to_expiry);
              return (
                <tr
                  key={row.stock_level_id}
                  className={cn(
                    "border-t border-border",
                    state === "expired" && "bg-danger-soft",
                    state === "soon" && "bg-warning-soft",
                  )}
                >
                  <td className="px-3 py-2.5">
                    <span className="font-mono">
                      {row.warehouse_code} / {row.location_code}
                    </span>{" "}
                    {row.location_kind && row.location_kind !== "storage" ? (
                      <StatusBadge
                        status={locationKindStatus(row.location_kind)}
                      />
                    ) : null}
                  </td>
                  <td className="px-3 py-2.5 font-mono">{row.lot_no ?? "-"}</td>
                  <td className="px-3 py-2.5">
                    {formatBbd(row.expiry_date)}{" "}
                    {state === "expired" ? (
                      <StatusBadge status="expiry.expired" />
                    ) : null}
                    {state === "soon" ? (
                      <StatusBadge status="expiry.soon" />
                    ) : null}
                  </td>
                  <td className="px-3 py-2.5 text-right font-semibold tabular-nums">
                    {(row.on_hand ?? 0).toLocaleString("th-TH")}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const TYPE_LABELS: Record<string, string> = {
  receive: "รับเข้า",
  issue: "เบิกออก",
  adjust: "ปรับยอด",
  transfer_out: "ย้ายออก",
  transfer_in: "ย้ายเข้า",
  import: "นำเข้ายอดตั้งต้น",
};

// The stock card: opening balance, every movement with a running balance, closing balance.
export async function ProductCardTab({
  productId,
  params,
}: {
  productId: string;
  params: RawParams;
}) {
  await connection();
  const today = bangkokDateString();
  const todayYmd = parseYmd(today);
  const monthAgo = todayYmd ? formatYmd({ ...todayYmd, day: 1 }) : today;
  const from = dateParam(params.from, monthAgo);
  const to = dateParam(params.to, today);
  const warehouseId = uuidParam(params.warehouse);
  const lotId = uuidParam(params.lot);

  const supabase = await createGuardedClient(["admin", "staff"]);
  const [warehouses, lots] = await Promise.all([
    supabase.from("warehouses").select("id, code").order("code"),
    supabase
      .from("lots")
      .select("id, lot_no")
      .eq("product_id", productId)
      .order("lot_no")
      .limit(200),
  ]);

  const range = daysBetween(from, to);
  const rangeOk = range !== null && range >= 0 && range <= 365;
  const card = rangeOk
    ? await supabase
        .rpc("report_stock_card", {
          p_product_id: productId,
          p_from: from,
          p_to: to,
          p_warehouse_id: warehouseId || undefined,
          p_lot_id: lotId || undefined,
        })
        .range(0, 999)
    : null;
  if (card?.error) logger.error("product.card_failed", card.error);

  const query = new URLSearchParams({ product: productId, from, to });
  if (warehouseId) query.set("warehouse", warehouseId);
  if (lotId) query.set("lot", lotId);

  return (
    <div className="flex flex-col gap-4">
      <form
        method="get"
        action={`/products/${productId}`}
        className="grid gap-3 rounded-xl border border-border bg-card p-4 md:grid-cols-[1fr_1fr_1fr_1fr_auto] md:items-end"
      >
        <input type="hidden" name="tab" value="card" />
        <label className="flex flex-col gap-1.5 text-base font-semibold">
          ตั้งแต่วันที่
          <Input name="from" type="date" defaultValue={from} />
        </label>
        <label className="flex flex-col gap-1.5 text-base font-semibold">
          ถึงวันที่
          <Input name="to" type="date" defaultValue={to} />
        </label>
        <label className="flex flex-col gap-1.5 text-base font-semibold">
          คลัง
          <NativeSelect name="warehouse" defaultValue={warehouseId}>
            <option value="">ทุกคลัง</option>
            {(warehouses.data ?? []).map((warehouse) => (
              <option key={warehouse.id} value={warehouse.id}>
                {warehouse.code}
              </option>
            ))}
          </NativeSelect>
        </label>
        <label className="flex flex-col gap-1.5 text-base font-semibold">
          ล็อต
          <NativeSelect name="lot" defaultValue={lotId}>
            <option value="">ทุกล็อต</option>
            {(lots.data ?? []).map((lot) => (
              <option key={lot.id} value={lot.id}>
                {lot.lot_no}
              </option>
            ))}
          </NativeSelect>
        </label>
        <Button type="submit" variant="secondary">
          แสดง Stock Card
        </Button>
      </form>

      {!rangeOk ? (
        <EmptyState
          icon={BoxesIcon}
          title="ช่วงวันที่ไม่ถูกต้อง (ต้องไม่เกิน 366 วัน และวันเริ่มต้องไม่เกินวันสิ้นสุด)"
        />
      ) : card?.error || !card?.data ? (
        <EmptyState
          icon={BoxesIcon}
          title="โหลด Stock Card ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง"
        />
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex justify-end">
            <ExportButton href={`/api/reports/stock-card?${query}`} />
          </div>
          <div className="relative overflow-x-auto rounded-xl border border-border bg-card">
            <table
              className="w-full min-w-[56rem] text-left text-[14px]"
              data-testid="stock-card"
            >
              <caption className="sr-only">Stock Card</caption>
              <thead>
                <tr className="bg-muted text-[13px] font-semibold">
                  <th scope="col" className="px-3 py-2.5">
                    เวลา
                  </th>
                  <th scope="col" className="px-3 py-2.5">
                    รายการ
                  </th>
                  <th scope="col" className="px-3 py-2.5">
                    ตำแหน่ง
                  </th>
                  <th scope="col" className="px-3 py-2.5">
                    ล็อต
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right">
                    รับ / จ่าย
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right">
                    คงเหลือ
                  </th>
                  <th scope="col" className="px-3 py-2.5">
                    เอกสาร
                  </th>
                  <th scope="col" className="px-3 py-2.5">
                    เหตุผล / ผู้ทำ
                  </th>
                </tr>
              </thead>
              <tbody>
                {card.data.map((row, index) => {
                  if (row.row_type !== "movement") {
                    return (
                      <tr
                        key={index}
                        data-row={row.row_type}
                        className="border-t border-border bg-muted font-semibold"
                      >
                        <td className="px-3 py-2.5" colSpan={5}>
                          {row.row_type === "opening"
                            ? `ยอดยกมา (ก่อน ${formatDate(from)})`
                            : `ยอดคงเหลือสิ้นสุด ${formatDate(to)}`}
                        </td>
                        <td
                          className="px-3 py-2.5 text-right tabular-nums"
                          data-testid={`card-${row.row_type}`}
                        >
                          {(row.balance ?? 0).toLocaleString("th-TH")}
                        </td>
                        <td colSpan={2} />
                      </tr>
                    );
                  }
                  const signed = formatSignedQuantity(row.qty_change ?? 0);
                  return (
                    <tr
                      key={index}
                      data-row="movement"
                      className="border-t border-border"
                    >
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        {formatDateTime(row.created_at)}
                      </td>
                      <td className="px-3 py-2.5">
                        {TYPE_LABELS[row.movement_type ?? ""] ??
                          row.movement_type}
                      </td>
                      <td className="px-3 py-2.5 font-mono">
                        {row.warehouse_code} / {row.location_code}
                      </td>
                      <td className="px-3 py-2.5 font-mono">
                        {row.lot_no ?? "-"}
                      </td>
                      <td
                        className={`px-3 py-2.5 text-right font-semibold tabular-nums ${signed.className}`}
                      >
                        {signed.text}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        {(row.balance ?? 0).toLocaleString("th-TH")}
                      </td>
                      <td className="px-3 py-2.5 font-mono">
                        {row.reference_no ?? "-"}
                      </td>
                      <td className="px-3 py-2.5">
                        {[row.reason, row.actor_name]
                          .filter(Boolean)
                          .join(" · ") || "-"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
