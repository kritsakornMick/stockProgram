"use client";

import { ChevronDownIcon } from "lucide-react";
import { useState } from "react";

import { ProductThumb } from "@/components/product-thumb";
import { StatusBadge } from "@/components/status-badge";
import {
  CELL,
  MobileLabel,
  ResponsiveTable,
  ROW,
  Th,
} from "@/components/responsive-table";
import type { PortalStockRow } from "@/features/portal/types";
import { formatBbd, formatNumber } from "@/lib/dates";
import { expiryState } from "@/lib/uom";
import { cn } from "@/lib/utils";

export type ProductGroup = {
  materialCode: string;
  description: string;
  imageUrl: string | null;
  rows: PortalStockRow[];
  totalEa: number;
  damagedEa: number;
  nearestDaysLeft: number | null;
  nearestBbd: string | null;
};

// One row per product; the lots of a product are the rows underneath it. With `attentionOnly`
// only the products whose nearest lot is expired or near its best-before date are kept (the
// "ใกล้หมดอายุ" card links here).
export function groupByProduct(
  rows: readonly PortalStockRow[],
  attentionOnly = false,
): ProductGroup[] {
  const groups = new Map<string, ProductGroup>();
  for (const row of rows) {
    let group = groups.get(row.materialCode);
    if (!group) {
      group = {
        materialCode: row.materialCode,
        description: row.description,
        imageUrl: row.imageUrl,
        rows: [],
        totalEa: 0,
        damagedEa: 0,
        nearestDaysLeft: null,
        nearestBbd: null,
      };
      groups.set(row.materialCode, group);
    }
    group.rows.push(row);
    group.totalEa += row.qtyEa;
    group.damagedEa += row.qtyDamagedEa;
    if (
      row.daysLeft !== null &&
      (group.nearestDaysLeft === null || row.daysLeft < group.nearestDaysLeft)
    ) {
      group.nearestDaysLeft = row.daysLeft;
      group.nearestBbd = row.bbd;
    }
  }
  const all = [...groups.values()];
  if (!attentionOnly) return all;
  return all.filter((group) => {
    const state = expiryState(group.nearestDaysLeft);
    return state === "soon" || state === "expired";
  });
}

function daysText(daysLeft: number): string {
  return daysLeft < 0
    ? `หมดอายุมา ${formatNumber(-daysLeft)} วัน`
    : `อีก ${formatNumber(daysLeft)} วัน`;
}

function ExpiryBadge({ state }: { state: ReturnType<typeof expiryState> }) {
  if (state === "expired") return <StatusBadge status="expiry.expired" />;
  if (state === "soon") return <StatusBadge status="expiry.soon" />;
  return null;
}

// The brand owner's "สต็อกของฉัน" (docs/phase-3b F7): one row per product with its photo, name and
// code, the total and the nearest BBD (never a cost or a value: owner decision 2026-10-14). A
// product with lots opens to show each lot. Column headers are English with Thai underneath: the
// brand owner reads English report fields.
export function PortalStockTable({
  groups,
}: {
  groups: readonly ProductGroup[];
}) {
  const [open, setOpen] = useState<Set<string>>(new Set());

  function toggle(code: string) {
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });
  }

  return (
    <ResponsiveTable
      caption="Stock Amount Report"
      testId="portal-stock-table"
      minWidth="md:min-w-[40rem]"
      head={
        <>
          <Th en="Material Code / Description" th="รหัสและชื่อสินค้า" />
          <Th en="Qty in EA" th="จำนวน (EA)" right />
          <Th en="Nearest BBD" th="วันหมดอายุใกล้สุด" />
          <Th en="Lots" th="ล็อต" right className="w-36" />
        </>
      }
    >
      {groups.map((group) => (
        <GroupRows
          key={group.materialCode}
          group={group}
          isOpen={open.has(group.materialCode)}
          onToggle={() => toggle(group.materialCode)}
        />
      ))}
    </ResponsiveTable>
  );
}

function GroupRows({
  group,
  isOpen,
  onToggle,
}: {
  group: ProductGroup;
  isOpen: boolean;
  onToggle: () => void;
}) {
  const expandable = group.rows.some((row) => row.lotNo !== null);
  const state = expiryState(group.nearestDaysLeft);
  const panelId = `portal-lots-${group.materialCode}`;
  const single = group.rows.length === 1 ? group.rows[0] : undefined;
  const lotCount = group.rows.filter((row) => row.lotNo !== null).length;
  const open = expandable && isOpen;
  return (
    <>
      <tr
        data-expiry={state}
        className={cn(
          ROW,
          state === "expired" && "bg-danger-soft/60 md:bg-danger-soft/50",
          state === "soon" && "bg-warning-soft/70 md:bg-warning-soft/60",
          open && "rounded-b-none border-b-0 md:border-b-0",
        )}
      >
        <td className={cn(CELL, "col-start-1 row-start-1")}>
          <div className="flex items-center gap-3">
            <ProductThumb
              url={group.imageUrl}
              alt={group.description}
              zoomable
              className="size-12 md:size-14"
            />
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="line-clamp-3 text-[15px] leading-snug font-semibold md:line-clamp-2">
                {group.description}
              </span>
              <span
                className="truncate font-mono text-[13px] text-muted-foreground"
                title={group.materialCode}
              >
                {group.materialCode}
              </span>
            </div>
          </div>
        </td>
        <td
          className={cn(
            CELL,
            "col-start-2 row-start-1 text-right tabular-nums md:align-middle",
          )}
        >
          <span className="block text-[18px] leading-tight font-bold md:text-[16px]">
            {formatNumber(group.totalEa)}
          </span>
          <span className="block text-[13px] text-muted-foreground">
            {single ? single.packDisplay : "EA"}
          </span>
        </td>
        <td
          className={cn(
            CELL,
            "col-start-1 self-center md:align-middle",
            !group.nearestBbd && "max-md:hidden",
          )}
        >
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <MobileLabel>BBD ใกล้สุด</MobileLabel>
            <span className="tabular-nums">
              {group.nearestBbd ? formatBbd(group.nearestBbd) : "-"}
            </span>
            <ExpiryBadge state={state} />
          </span>
          {group.nearestDaysLeft !== null ? (
            <span className="block text-[13px] text-muted-foreground tabular-nums">
              {daysText(group.nearestDaysLeft)}
            </span>
          ) : null}
        </td>
        <td
          className={cn(
            CELL,
            "col-start-2 self-center text-right md:align-middle",
            !expandable && "max-md:hidden",
          )}
        >
          {expandable ? (
            <button
              type="button"
              onClick={onToggle}
              aria-expanded={isOpen}
              aria-controls={panelId}
              aria-label={`${isOpen ? "ซ่อน" : "ดู"}ล็อตของ ${group.materialCode}`}
              className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full border border-border bg-card px-4 text-[14px] font-semibold whitespace-nowrap text-primary-hover outline-none hover:bg-primary-soft focus-visible:ring-2 focus-visible:ring-ring md:min-h-9 md:px-3"
            >
              {formatNumber(lotCount)} ล็อต
              <ChevronDownIcon
                className={cn(
                  "size-4 shrink-0 transition-transform",
                  isOpen && "rotate-180",
                )}
                aria-hidden="true"
              />
            </button>
          ) : (
            <span className="text-muted-foreground">-</span>
          )}
        </td>
      </tr>
      {open ? (
        <tr
          id={panelId}
          className="-mt-3 block rounded-b-xl border border-t-0 border-border bg-card px-4 pb-4 md:mt-0 md:table-row md:rounded-none md:border-0 md:p-0"
        >
          <td colSpan={4} className="block p-0 md:table-cell md:px-4 md:pb-4">
            <div className="overflow-hidden rounded-lg border border-border bg-muted/40">
              <table className="w-full text-left text-[14px]">
                <caption className="sr-only">
                  ล็อตของ {group.materialCode}
                </caption>
                <thead>
                  <tr className="bg-muted">
                    <Th en="Lot No." th="เลขล็อต" className="static" />
                    <Th
                      en="BBD"
                      th="วันหมดอายุ"
                      className="static hidden md:table-cell"
                    />
                    <Th
                      en="Qty in EA"
                      th="จำนวน (EA)"
                      right
                      className="static"
                    />
                    <Th
                      en="Damaged (EA)"
                      th="ชำรุด (EA)"
                      right
                      className="static hidden md:table-cell"
                    />
                  </tr>
                </thead>
                <tbody>
                  {group.rows.map((row, index) => {
                    const lotState = expiryState(row.daysLeft);
                    return (
                      <tr
                        key={`${row.lotNo}-${index}`}
                        data-expiry={lotState}
                        className="border-t border-border bg-card"
                      >
                        <td className="px-4 py-2.5 align-top">
                          <span className="block font-mono font-semibold">
                            {row.lotNo ?? "-"}
                          </span>
                          <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 md:hidden">
                            <span className="tabular-nums">
                              BBD {formatBbd(row.bbd)}
                            </span>
                            <ExpiryBadge state={lotState} />
                          </span>
                          {row.daysLeft !== null ? (
                            <span className="block text-[13px] text-muted-foreground tabular-nums md:hidden">
                              {daysText(row.daysLeft)}
                            </span>
                          ) : null}
                        </td>
                        <td className="hidden px-4 py-2.5 align-top md:table-cell">
                          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <span className="tabular-nums">
                              {formatBbd(row.bbd)}
                            </span>
                            <ExpiryBadge state={lotState} />
                          </span>
                          {row.daysLeft !== null ? (
                            <span className="block text-[13px] text-muted-foreground tabular-nums">
                              {daysText(row.daysLeft)}
                            </span>
                          ) : null}
                        </td>
                        <td className="px-4 py-2.5 text-right align-top tabular-nums">
                          <span className="block font-semibold">
                            {formatNumber(row.qtyEa)}
                          </span>
                          <span className="block text-[13px] text-muted-foreground">
                            {row.packDisplay}
                          </span>
                          {row.qtyDamagedEa > 0 ? (
                            <span className="block text-[13px] text-danger md:hidden">
                              ชำรุด {formatNumber(row.qtyDamagedEa)}
                            </span>
                          ) : null}
                        </td>
                        <td className="hidden px-4 py-2.5 text-right align-top tabular-nums md:table-cell">
                          {row.qtyDamagedEa > 0
                            ? formatNumber(row.qtyDamagedEa)
                            : "-"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </td>
        </tr>
      ) : null}
    </>
  );
}
