"use client";

import { ChevronRightIcon } from "lucide-react";
import { useState } from "react";

import { StatusBadge } from "@/components/status-badge";
import type { PortalStockRow } from "@/features/portal/types";
import { formatBbd, formatNumber } from "@/lib/dates";
import { formatAmount, formatUnitCost, sumAmounts } from "@/lib/money";
import { expiryState } from "@/lib/uom";
import { cn } from "@/lib/utils";

type ProductGroup = {
  materialCode: string;
  description: string;
  rows: PortalStockRow[];
  totalEa: number;
  damagedEa: number;
  nearestDaysLeft: number | null;
  nearestBbd: string | null;
};

// One row per product; the lots of a product are the rows underneath it.
function groupByProduct(rows: PortalStockRow[]): ProductGroup[] {
  const groups = new Map<string, ProductGroup>();
  for (const row of rows) {
    let group = groups.get(row.materialCode);
    if (!group) {
      group = {
        materialCode: row.materialCode,
        description: row.description,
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
  return [...groups.values()];
}

function Th({
  en,
  th,
  right,
  className,
}: {
  en: string;
  th: string;
  right?: boolean;
  className?: string;
}) {
  return (
    <th
      scope="col"
      className={cn(
        "px-3 py-2.5 align-bottom",
        right && "text-right",
        className,
      )}
    >
      <span className="block text-[13px] font-semibold">{en}</span>
      <span className="block text-[13px] font-normal text-muted-foreground">
        {th}
      </span>
    </th>
  );
}

function ValueCell({ rows }: { rows: PortalStockRow[] }) {
  const { total, unknown } = sumAmounts(rows.map((row) => row.valueThb));
  if (total === null) {
    return <StatusBadge status="cost.missing" />;
  }
  return (
    <>
      <span data-testid="portal-row-value">{formatAmount(total)}</span>
      {unknown > 0 ? (
        <span className="block text-[13px] text-muted-foreground">
          ไม่รวม {formatNumber(unknown)} ล็อตที่ไม่มีต้นทุน
        </span>
      ) : null}
    </>
  );
}

// The brand owner's "สต็อกของฉัน" (docs/phase-3b F7): one row per product with the total, the
// value and the nearest BBD. A product with lots opens to show each lot. Column headers are
// English with Thai underneath: the brand owner reads English report fields.
export function PortalStockTable({ rows }: { rows: PortalStockRow[] }) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const groups = groupByProduct(rows);

  function toggle(code: string) {
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });
  }

  return (
    <div className="relative overflow-x-auto rounded-xl border border-border bg-card">
      <table
        className="w-full min-w-[44rem] text-left text-[14px]"
        data-testid="portal-stock-table"
      >
        <caption className="sr-only">Stock Amount Report</caption>
        <thead>
          <tr className="bg-muted">
            <Th en="Material Code" th="รหัสสินค้า" />
            <Th en="Material Description" th="ชื่อสินค้า" />
            <Th en="Qty in EA" th="จำนวน (EA)" right />
            <Th en="Nearest BBD" th="วันหมดอายุใกล้สุด" />
            <Th en="Value (THB)" th="มูลค่า (บาท)" right />
          </tr>
        </thead>
        <tbody>
          {groups.map((group) => {
            const expandable = group.rows.some((row) => row.lotNo !== null);
            const isOpen = open.has(group.materialCode);
            const state = expiryState(group.nearestDaysLeft);
            const panelId = `portal-lots-${group.materialCode}`;
            return (
              <GroupRows
                key={group.materialCode}
                group={group}
                expandable={expandable}
                isOpen={isOpen}
                state={state}
                panelId={panelId}
                onToggle={() => toggle(group.materialCode)}
              />
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function GroupRows({
  group,
  expandable,
  isOpen,
  state,
  panelId,
  onToggle,
}: {
  group: ProductGroup;
  expandable: boolean;
  isOpen: boolean;
  state: ReturnType<typeof expiryState>;
  panelId: string;
  onToggle: () => void;
}) {
  const single = group.rows.length === 1 ? group.rows[0] : undefined;
  return (
    <>
      <tr
        data-expiry={state}
        className={cn(
          "border-t border-border",
          state === "expired" && "bg-danger-soft",
          state === "soon" && "bg-warning-soft",
        )}
      >
        <td className="max-w-[12rem] px-3 py-2">
          {expandable ? (
            <button
              type="button"
              onClick={onToggle}
              aria-expanded={isOpen}
              aria-controls={panelId}
              aria-label={`${isOpen ? "ซ่อน" : "ดู"}ล็อตของ ${group.materialCode}`}
              className="flex min-h-11 w-full items-center gap-1.5 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ChevronRightIcon
                className={cn(
                  "size-5 shrink-0 transition-transform",
                  isOpen && "rotate-90",
                )}
                aria-hidden="true"
              />
              <span
                className="truncate font-mono font-semibold"
                title={group.materialCode}
              >
                {group.materialCode}
              </span>
            </button>
          ) : (
            <span
              className="block truncate font-mono font-semibold"
              title={group.materialCode}
            >
              {group.materialCode}
            </span>
          )}
        </td>
        <td className="px-3 py-2">{group.description}</td>
        <td className="px-3 py-2 text-right font-semibold tabular-nums">
          {formatNumber(group.totalEa)}
          {single ? (
            <span className="block text-[13px] font-normal text-muted-foreground">
              {single.packDisplay}
            </span>
          ) : null}
        </td>
        <td className="px-3 py-2">
          {group.nearestBbd ? formatBbd(group.nearestBbd) : "-"}{" "}
          {state === "expired" ? <StatusBadge status="expiry.expired" /> : null}
          {state === "soon" ? <StatusBadge status="expiry.soon" /> : null}
        </td>
        <td className="px-3 py-2 text-right tabular-nums">
          <ValueCell rows={group.rows} />
        </td>
      </tr>
      {expandable && isOpen ? (
        <tr id={panelId} className="border-t border-border bg-muted/50">
          <td colSpan={5} className="p-0">
            <table className="w-full text-left text-[14px]">
              <caption className="sr-only">
                ล็อตของ {group.materialCode}
              </caption>
              <thead>
                <tr>
                  <Th en="Lot No." th="เลขล็อต" className="pl-10" />
                  <Th en="BBD" th="วันหมดอายุ" />
                  <Th en="Qty in EA" th="จำนวน (EA)" right />
                  <Th en="Damaged (EA)" th="ชำรุด (EA)" right />
                  <Th en="Unit cost" th="ต้นทุน/EA (บาท)" right />
                  <Th en="Value (THB)" th="มูลค่า (บาท)" right />
                </tr>
              </thead>
              <tbody>
                {group.rows.map((row, index) => {
                  const lotState = expiryState(row.daysLeft);
                  return (
                    <tr
                      key={`${row.lotNo}-${index}`}
                      data-expiry={lotState}
                      className="border-t border-border"
                    >
                      <td className="py-2 pr-3 pl-10 font-mono">
                        {row.lotNo ?? "-"}
                      </td>
                      <td className="px-3 py-2">
                        {formatBbd(row.bbd)}{" "}
                        {lotState === "expired" ? (
                          <StatusBadge status="expiry.expired" />
                        ) : null}
                        {lotState === "soon" ? (
                          <StatusBadge status="expiry.soon" />
                        ) : null}
                        {row.daysLeft !== null ? (
                          <span className="block text-[13px] text-muted-foreground tabular-nums">
                            {row.daysLeft < 0
                              ? `หมดอายุมา ${formatNumber(-row.daysLeft)} วัน`
                              : `อีก ${formatNumber(row.daysLeft)} วัน`}
                          </span>
                        ) : null}
                      </td>
                      <td className="px-3 py-2 text-right font-semibold tabular-nums">
                        {formatNumber(row.qtyEa)}
                        <span className="block text-[13px] font-normal text-muted-foreground">
                          {row.packDisplay}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {row.qtyDamagedEa > 0
                          ? formatNumber(row.qtyDamagedEa)
                          : "-"}
                      </td>
                      {row.valueThb === null ? (
                        <td
                          colSpan={2}
                          className="px-3 py-2 text-right"
                          data-testid="portal-no-cost"
                        >
                          <StatusBadge status="cost.missing" />
                        </td>
                      ) : (
                        <>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {formatUnitCost(row.unitCost)}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {formatAmount(row.valueThb)}
                          </td>
                        </>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </td>
        </tr>
      ) : null}
    </>
  );
}
