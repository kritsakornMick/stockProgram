"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { loadMovementsAction } from "@/features/stock/report-actions";
import type { MovementRow } from "@/features/stock/report-types";
import { formatBbd, formatDateTime } from "@/lib/dates";
import { formatSignedQuantity } from "@/lib/status";

const TYPE_LABELS: Record<string, string> = {
  receive: "รับเข้า",
  issue: "เบิกออก",
  adjust: "ปรับยอด",
  transfer_out: "ย้ายออก",
  transfer_in: "ย้ายเข้า",
  pick: "หยิบ",
  unpick: "คืนจากการหยิบ",
  return: "รับคืน",
  count: "นับสต็อก",
  import: "นำเข้ายอดตั้งต้น",
};

// The movements report with a keyset "โหลดเพิ่ม" button: the next page continues after the last
// id seen, so rows added meanwhile never shift the pages.
export function MovementsTable({
  filters,
  initialRows,
  initialHasMore,
}: {
  filters: Record<string, unknown>;
  initialRows: MovementRow[];
  initialHasMore: boolean;
}) {
  const [rows, setRows] = useState(initialRows);
  const [hasMore, setHasMore] = useState(initialHasMore);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function loadMore() {
    const last = rows.at(-1);
    if (!last) return;
    setBusy(true);
    setError(null);
    const result = await loadMovementsAction(filters, last.id);
    setBusy(false);
    if (!result.ok) {
      setError(result.error.message);
      return;
    }
    setRows((current) => [...current, ...result.data.rows]);
    setHasMore(result.data.hasMore);
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="relative overflow-x-auto rounded-xl border border-border bg-card">
        <table
          className="w-full min-w-[72rem] text-left text-[14px]"
          data-testid="movements-table"
        >
          <caption className="sr-only">การเคลื่อนไหวสต็อก</caption>
          <thead>
            <tr className="sticky top-0 bg-muted text-[13px] font-semibold">
              <th scope="col" className="px-3 py-2.5">
                เวลา
              </th>
              <th scope="col" className="px-3 py-2.5">
                ประเภท
              </th>
              <th scope="col" className="px-3 py-2.5">
                รหัสสินค้า
              </th>
              <th scope="col" className="px-3 py-2.5">
                ชื่อสินค้า
              </th>
              <th scope="col" className="px-3 py-2.5">
                ตำแหน่ง
              </th>
              <th scope="col" className="px-3 py-2.5">
                ล็อต / BBD
              </th>
              <th scope="col" className="px-3 py-2.5 text-right">
                จำนวน (EA)
              </th>
              <th scope="col" className="px-3 py-2.5 text-right">
                คงเหลือ
              </th>
              <th scope="col" className="px-3 py-2.5">
                เอกสาร
              </th>
              <th scope="col" className="px-3 py-2.5">
                เหตุผล
              </th>
              <th scope="col" className="px-3 py-2.5">
                ผู้ทำรายการ
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const signed = formatSignedQuantity(row.qtyChange);
              return (
                <tr key={row.id} className="border-t border-border">
                  <td className="px-3 py-2 whitespace-nowrap">
                    {formatDateTime(row.createdAt)}
                  </td>
                  <td className="px-3 py-2">
                    {TYPE_LABELS[row.movementType] ?? row.movementType}
                  </td>
                  <td className="px-3 py-2 font-mono font-semibold">
                    {row.sku}
                  </td>
                  <td className="px-3 py-2">{row.productName}</td>
                  <td className="px-3 py-2 font-mono">
                    {row.warehouseCode} / {row.locationCode}
                  </td>
                  <td className="px-3 py-2">
                    <span className="font-mono">{row.lotNo ?? "-"}</span>
                    {row.expiryDate ? ` · ${formatBbd(row.expiryDate)}` : ""}
                  </td>
                  <td
                    className={`px-3 py-2 text-right font-semibold tabular-nums ${signed.className}`}
                  >
                    {signed.text}
                    {row.enteredUom && row.enteredQty ? (
                      <span className="block text-[12px] font-normal text-muted-foreground">
                        ({row.enteredQty.toLocaleString("th-TH")}{" "}
                        {row.enteredUom})
                      </span>
                    ) : null}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {row.balanceAfter.toLocaleString("th-TH")}
                  </td>
                  <td className="px-3 py-2 font-mono">
                    {row.referenceNo ?? "-"}
                  </td>
                  <td className="px-3 py-2">{row.reason ?? "-"}</td>
                  <td className="px-3 py-2">{row.actorName ?? "-"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {error ? (
        <p role="alert" className="text-base font-medium text-danger">
          {error}
        </p>
      ) : null}
      {hasMore ? (
        <Button
          type="button"
          variant="secondary"
          className="self-center"
          onClick={loadMore}
          disabled={busy}
          data-testid="load-more"
        >
          {busy ? "กำลังโหลด…" : "โหลดเพิ่ม"}
        </Button>
      ) : (
        <p className="text-center text-sm text-muted-foreground">
          แสดงครบทุกรายการแล้ว
        </p>
      )}
    </div>
  );
}
