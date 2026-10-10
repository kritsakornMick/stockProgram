import { StatusBadge } from "@/components/status-badge";
import type { ReconciliationRow } from "@/features/stock/types";
import { formatBbd } from "@/lib/dates";
import type { StatusKey } from "@/lib/status";

const STATUS_KEYS: Record<ReconciliationRow["status"], StatusKey> = {
  ok: "recon.ok",
  short: "recon.short",
  over: "recon.over",
  unexpected: "recon.unexpected",
  bbd_mismatch: "recon.bbd_mismatch",
};

function differenceText(row: ReconciliationRow): string {
  if (row.difference === null) return "-";
  if (row.difference === 0) return "0";
  return `${row.difference > 0 ? "+" : "−"}${Math.abs(row.difference).toLocaleString("th-TH")}`;
}

// Expected on the invoice against received, per product and lot (FR-41). It is the server's
// answer after every save, never a number computed in the browser.
export function ReconciliationPanel({
  rows,
  hasExpected,
}: {
  rows: ReconciliationRow[];
  hasExpected: boolean;
}) {
  if (rows.length === 0) {
    return (
      <p className="text-base text-muted-foreground">ยังไม่มีรายการรับเข้า</p>
    );
  }
  return (
    <div className="flex flex-col gap-2" data-testid="reconciliation">
      {hasExpected ? null : (
        <p className="text-sm text-muted-foreground">
          ใบรับนี้ไม่มีรายการตาม Invoice จึงไม่มีอะไรให้เทียบ
        </p>
      )}
      <div className="relative overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full min-w-[34rem] text-left text-[14px]">
          <caption className="sr-only">
            เทียบรายการตาม Invoice กับที่รับจริง
          </caption>
          <thead>
            <tr className="bg-muted text-[13px] font-semibold">
              <th scope="col" className="px-3 py-2.5">
                สินค้า
              </th>
              <th scope="col" className="px-3 py-2.5">
                ล็อต / BBD
              </th>
              <th scope="col" className="px-3 py-2.5 text-right">
                ตาม Invoice
              </th>
              <th scope="col" className="px-3 py-2.5 text-right">
                รับจริง
              </th>
              <th scope="col" className="px-3 py-2.5 text-right">
                ผลต่าง
              </th>
              <th scope="col" className="px-3 py-2.5">
                สถานะ
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={`${row.productId}-${row.lotNo ?? ""}-${row.expectedQty ?? "x"}`}
                data-status={row.status}
                className="border-t border-border"
              >
                <td className="px-3 py-2.5">
                  <span className="font-mono font-semibold">{row.sku}</span>
                  <span className="block text-[13px] text-muted-foreground">
                    {row.productName}
                  </span>
                </td>
                <td className="px-3 py-2.5">
                  <span className="font-mono">{row.lotNo ?? "-"}</span>
                  <span className="block text-[13px] text-muted-foreground">
                    {row.expectedExpiry || row.receivedExpiry
                      ? `${formatBbd(row.expectedExpiry)} → ${formatBbd(row.receivedExpiry)}`
                      : ""}
                  </span>
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums">
                  {row.expectedQty === null
                    ? "-"
                    : row.expectedQty.toLocaleString("th-TH")}
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums">
                  {row.receivedQty.toLocaleString("th-TH")}
                </td>
                <td className="px-3 py-2.5 text-right font-semibold tabular-nums">
                  {differenceText(row)}
                </td>
                <td className="px-3 py-2.5">
                  <StatusBadge status={STATUS_KEYS[row.status]} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
