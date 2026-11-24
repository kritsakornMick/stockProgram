"use client";

import { ChevronRightIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { useFeatures } from "@/components/features-provider";
import { ProductThumb } from "@/components/product-thumb";
import { StatusBadge } from "@/components/status-badge";
import { stockAtAction } from "@/features/stock/actions";
import type { StockRow } from "@/features/stock/types";
import { formatBbd } from "@/lib/dates";
import { formatAmount } from "@/lib/money";
import { locationKindStatus } from "@/lib/status";
import { expiryState, formatPackQty } from "@/lib/uom";
import { cn } from "@/lib/utils";

export type ProductStockRow = {
  productId: string;
  sku: string;
  name: string;
  unit: string;
  customerCode: string;
  totalEa: number;
  damagedEa: number;
  valueThb: number;
  rowsWithoutCost: number;
  nearestExpiry: string | null;
  hasExpired: boolean;
  hasSoon: boolean;
  isLow: boolean;
  lotCount: number;
  locationCount: number;
  packUom: string | null;
  packQtyPerUnit: number | null;
  // A presigned link to the photo, or null (no photo, or photos are not set up).
  imageUrl: string | null;
};

// The stock list, one row per product (docs/phase-3b F3, DESIGN v2.6): code and name, the owner
// as a small chip, the total in EA with the pack display, the value and the nearest BBD, and a
// status chip. A row opens to show its locations and lots. Money is formatted as the database
// gave it; the details are loaded when a row is opened.
export function StockProductTable({
  rows,
  warehouseId,
}: {
  rows: ProductStockRow[];
  warehouseId: string;
}) {
  const features = useFeatures();
  const [open, setOpen] = useState<string | null>(null);
  const [details, setDetails] = useState<Record<string, StockRow[] | "error">>(
    {},
  );

  async function toggle(productId: string) {
    if (open === productId) {
      setOpen(null);
      return;
    }
    setOpen(productId);
    if (details[productId]) return;
    const result = await stockAtAction({
      productId,
      warehouseId: warehouseId || null,
    });
    setDetails((current) => ({
      ...current,
      [productId]: result.ok ? result.data : "error",
    }));
  }

  const columns = features.lots ? 7 : 6;

  return (
    <div className="relative overflow-x-auto rounded-xl border border-border bg-card">
      <table
        className="w-full text-left text-[14px] md:min-w-[52rem]"
        data-testid="stock-product-table"
      >
        <caption className="sr-only">สต็อกคงเหลือตามสินค้า</caption>
        <thead>
          <tr className="sticky top-0 bg-muted text-[13px] font-semibold">
            <th scope="col" className="w-10 px-2 py-2.5">
              <span className="sr-only">ดูตำแหน่งและล็อต</span>
            </th>
            <th scope="col" className="px-3 py-2.5">
              สินค้า
            </th>
            <th scope="col" className="hidden px-3 py-2.5 md:table-cell">
              เจ้าของ
            </th>
            <th
              scope="col"
              className="hidden px-3 py-2.5 text-right md:table-cell"
            >
              คงเหลือ
            </th>
            <th
              scope="col"
              className="hidden px-3 py-2.5 text-right md:table-cell"
            >
              มูลค่า (บาท)
            </th>
            {features.lots ? (
              <th scope="col" className="hidden px-3 py-2.5 md:table-cell">
                BBD ใกล้สุด
              </th>
            ) : null}
            <th scope="col" className="hidden px-3 py-2.5 md:table-cell">
              สถานะ
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const expanded = open === row.productId;
            const detail = details[row.productId];
            return (
              <ProductRow
                key={row.productId}
                row={row}
                expanded={expanded}
                detail={detail}
                columns={columns}
                onToggle={() => void toggle(row.productId)}
              />
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ProductRow({
  row,
  expanded,
  detail,
  columns,
  onToggle,
}: {
  row: ProductStockRow;
  expanded: boolean;
  detail: StockRow[] | "error" | undefined;
  columns: number;
  onToggle: () => void;
}) {
  const features = useFeatures();
  return (
    <>
      <tr
        className={cn("border-t border-border", expanded && "bg-muted/60")}
        data-testid="stock-product-row"
        data-sku={row.sku}
      >
        <td className="px-2 py-2.5">
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={expanded}
            aria-label={`ดูตำแหน่งและล็อตของ ${row.sku}`}
            className="flex size-11 items-center justify-center rounded-md hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ChevronRightIcon
              className={cn(
                "size-5 transition-transform",
                expanded && "rotate-90",
              )}
              aria-hidden="true"
            />
          </button>
        </td>
        <td className="max-w-[22rem] px-3 py-2.5">
          <div className="flex items-start gap-3">
            <ProductThumb
              url={row.imageUrl}
              alt={row.name}
              zoomable
              className="size-12"
            />
            <div className="min-w-0 flex-1">
              <Link
                href={`/products/${row.productId}`}
                className="font-mono font-semibold hover:underline"
                title={row.sku}
              >
                {row.sku}
              </Link>
              <span className="block truncate" title={row.name}>
                {row.name}
              </span>
              <Link
                href={`/stock/adjust?code=${encodeURIComponent(row.sku)}`}
                className="mt-1 inline-flex min-h-8 items-center text-[13px] font-medium text-info hover:underline"
                data-testid="stock-row-adjust"
              >
                ปรับยอด
              </Link>
              <span className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 md:hidden">
                <OwnerChip code={row.customerCode} />
                <span className="font-semibold tabular-nums">
                  {row.totalEa.toLocaleString("th-TH")} {row.unit}
                </span>
                {row.rowsWithoutCost > 0 ? (
                  <span data-testid="no-cost">
                    <StatusBadge status="cost.missing" />
                  </span>
                ) : (
                  <span className="tabular-nums" data-testid="row-value">
                    {formatAmount(row.valueThb)}
                  </span>
                )}
                <StatusChips row={row} />
              </span>
            </div>
          </div>
        </td>
        <td className="hidden px-3 py-2.5 md:table-cell">
          <OwnerChip code={row.customerCode} />
        </td>
        <td className="hidden px-3 py-2.5 text-right tabular-nums md:table-cell">
          <span className="font-semibold">
            {row.totalEa.toLocaleString("th-TH")} {row.unit}
          </span>
          {row.packUom ? (
            <span className="block text-[13px] text-muted-foreground">
              {formatPackQty(
                row.totalEa,
                { uom: row.packUom, perUnit: row.packQtyPerUnit },
                row.unit,
              )}
            </span>
          ) : null}
          {row.damagedEa > 0 ? (
            <span className="block text-[13px] text-danger-soft-foreground">
              ชำรุด {row.damagedEa.toLocaleString("th-TH")}
            </span>
          ) : null}
        </td>
        <td className="hidden px-3 py-2.5 text-right tabular-nums md:table-cell">
          {row.rowsWithoutCost > 0 ? (
            <span data-testid="no-cost">
              <StatusBadge status="cost.missing" />
            </span>
          ) : (
            <span data-testid="row-value">{formatAmount(row.valueThb)}</span>
          )}
        </td>
        {features.lots ? (
          <td className="hidden px-3 py-2.5 whitespace-nowrap md:table-cell">
            {formatBbd(row.nearestExpiry)}
          </td>
        ) : null}
        <td className="hidden px-3 py-2.5 md:table-cell">
          <StatusChips row={row} />
        </td>
      </tr>
      {expanded ? (
        <tr className="border-t border-border bg-muted/40">
          <td colSpan={columns} className="px-3 py-3">
            {detail === undefined ? (
              <p className="text-base text-muted-foreground">กำลังโหลด…</p>
            ) : detail === "error" ? (
              <p className="text-base text-danger-soft-foreground">
                โหลดตำแหน่งและล็อตไม่สำเร็จ กรุณาลองใหม่
              </p>
            ) : detail.length === 0 ? (
              <p className="text-base text-muted-foreground">ไม่มีสต็อก</p>
            ) : (
              <ul
                className="flex flex-col gap-1"
                data-testid="stock-product-detail"
              >
                {detail.map((line, index) => {
                  const state = expiryState(line.daysToExpiry);
                  return (
                    <li
                      key={index}
                      className={cn(
                        "flex flex-wrap items-center justify-between gap-2 rounded-md bg-card px-3 py-2 text-base",
                        state === "expired" && "bg-danger-soft",
                        state === "soon" && "bg-warning-soft",
                      )}
                    >
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="font-mono">{line.locationCode}</span>
                        {line.locationKind !== "storage" ? (
                          <StatusBadge
                            status={locationKindStatus(line.locationKind)}
                          />
                        ) : null}
                        {features.lots && line.lotNo ? (
                          <span className="font-mono">ล็อต {line.lotNo}</span>
                        ) : null}
                        {features.lots && line.expiryDate ? (
                          <span>BBD {formatBbd(line.expiryDate)}</span>
                        ) : null}
                      </span>
                      <span className="font-semibold tabular-nums">
                        {line.onHand.toLocaleString("th-TH")} {row.unit}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </td>
        </tr>
      ) : null}
    </>
  );
}

function OwnerChip({ code }: { code: string }) {
  return (
    <span
      className="inline-flex rounded-sm border border-border bg-muted px-2 font-mono text-[13px] font-medium"
      title={code}
    >
      {code}
    </span>
  );
}

function StatusChips({ row }: { row: ProductStockRow }) {
  const features = useFeatures();
  return (
    <span className="flex flex-wrap gap-1">
      {features.lots && row.hasExpired ? (
        <StatusBadge status="expiry.expired" />
      ) : null}
      {features.lots && !row.hasExpired && row.hasSoon ? (
        <StatusBadge status="expiry.soon" />
      ) : null}
      {row.isLow ? <StatusBadge status="low-stock" /> : null}
      {!row.hasExpired && !row.hasSoon && !row.isLow ? (
        <StatusBadge status="stock.ok" />
      ) : null}
    </span>
  );
}
