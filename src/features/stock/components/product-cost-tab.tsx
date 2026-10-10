import { CoinsIcon } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { StatusBadge } from "@/components/status-badge";
import { RevalueDialog } from "@/features/stock/components/revalue-dialog";
import { createGuardedClient } from "@/lib/auth";
import { formatBbd, formatDateTime } from "@/lib/dates";
import { logger } from "@/lib/logger";
import { formatAmount, formatUnitCost } from "@/lib/money";

// The "ต้นทุน" tab of a product: the cost pool of each lot (average cost and value as of now),
// the receipts with the cost they came in at, and the corrections an admin made. Money is
// formatted from what the database returns, never calculated here.
export async function ProductCostTab({
  productId,
  customerId,
  standardCost,
  unit,
  canRevalue,
}: {
  productId: string;
  customerId: string;
  standardCost: number | null;
  unit: string;
  canRevalue: boolean;
}) {
  const supabase = await createGuardedClient(["admin", "staff"]);
  const [valuation, receipts, revaluations] = await Promise.all([
    supabase.rpc("report_stock_valuation", { p_customer_id: customerId }),
    supabase
      .from("stock_movements")
      .select(
        "id, created_at, movement_type, qty_change, unit_cost, value_change, reference_id, lots(lot_no)",
      )
      .eq("product_id", productId)
      .in("movement_type", ["receive", "import"])
      .order("id", { ascending: false })
      .limit(50),
    supabase
      .from("cost_revaluations")
      .select(
        "id, created_at, old_avg, new_avg, qty_at_time, value_change, reason, lots(lot_no)",
      )
      .eq("product_id", productId)
      .order("created_at", { ascending: false })
      .limit(50),
  ]);
  if (valuation.error)
    logger.error("product.cost_valuation_failed", valuation.error);
  if (receipts.error)
    logger.error("product.cost_receipts_failed", receipts.error);
  if (revaluations.error)
    logger.error("product.cost_revaluations_failed", revaluations.error);

  const receiptIds = [
    ...new Set((receipts.data ?? []).map((row) => row.reference_id ?? "")),
  ].filter((id) => id !== "");
  const docs =
    receiptIds.length > 0
      ? await supabase
          .from("inbound_receipts")
          .select("id, receipt_no")
          .in("id", receiptIds)
      : { data: [] as { id: string; receipt_no: string }[] };
  const docNo = new Map((docs.data ?? []).map((d) => [d.id, d.receipt_no]));

  const pools = (valuation.data ?? []).filter(
    (row) => row.row_kind === "row" && row.product_id === productId,
  );

  return (
    <div className="flex flex-col gap-8" data-testid="product-cost-tab">
      <p className="text-base">
        ต้นทุนมาตรฐาน:{" "}
        <strong className="tabular-nums">
          {standardCost === null ? "ยังไม่ตั้ง" : formatUnitCost(standardCost)}
        </strong>{" "}
        {standardCost === null ? "" : `บาท/${unit}`}
      </p>

      <section className="flex flex-col gap-3">
        <h2 className="text-[22px] font-semibold">ต้นทุนเฉลี่ยตามล็อต</h2>
        {pools.length === 0 ? (
          <EmptyState icon={CoinsIcon} title="สินค้านี้ยังไม่มีสต็อก" />
        ) : (
          <div className="relative overflow-x-auto rounded-xl border border-border bg-card">
            <table
              className="w-full min-w-[40rem] text-left text-[14px]"
              data-testid="cost-pools"
            >
              <caption className="sr-only">ต้นทุนเฉลี่ยตามล็อต</caption>
              <thead>
                <tr className="bg-muted text-[13px] font-semibold">
                  <th scope="col" className="px-3 py-2.5">
                    ล็อต
                  </th>
                  <th scope="col" className="px-3 py-2.5">
                    BBD
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right">
                    คงเหลือ
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right">
                    ต้นทุนเฉลี่ย/{unit}
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right">
                    มูลค่า (บาท)
                  </th>
                  <th scope="col" className="px-3 py-2.5">
                    <span className="sr-only">ปรับ</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {pools.map((pool) => {
                  const qty = Number(pool.qty_ea) + Number(pool.qty_damaged_ea);
                  const label = pool.lot_no
                    ? `ล็อต ${pool.lot_no}`
                    : "สินค้านี้";
                  return (
                    <tr
                      key={pool.lot_id ?? "none"}
                      className="border-t border-border"
                    >
                      <td className="px-3 py-2.5 font-mono">
                        {pool.lot_no ?? "-"}
                      </td>
                      <td className="px-3 py-2.5">{formatBbd(pool.bbd)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        {qty.toLocaleString("th-TH")}
                      </td>
                      {pool.no_cost ? (
                        <td
                          colSpan={2}
                          className="px-3 py-2.5 text-right"
                          data-testid="pool-no-cost"
                        >
                          <StatusBadge status="cost.missing" />
                        </td>
                      ) : (
                        <>
                          <td
                            className="px-3 py-2.5 text-right tabular-nums"
                            data-testid="pool-avg"
                          >
                            {formatUnitCost(pool.avg_unit_cost)}
                          </td>
                          <td
                            className="px-3 py-2.5 text-right tabular-nums"
                            data-testid="pool-value"
                          >
                            {formatAmount(pool.total_value_thb)}
                          </td>
                        </>
                      )}
                      <td className="px-3 py-2.5 text-right">
                        {canRevalue ? (
                          <RevalueDialog
                            productId={productId}
                            lotId={pool.lot_id}
                            lotLabel={label}
                            currentAvg={
                              pool.no_cost
                                ? "ไม่ทราบ"
                                : formatUnitCost(pool.avg_unit_cost)
                            }
                          />
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {canRevalue ? null : (
          <p className="text-base text-muted-foreground">
            เฉพาะแอดมินที่ยืนยันตัวตนสองขั้นตอนเท่านั้นที่ปรับต้นทุนได้
          </p>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-[22px] font-semibold">
          ประวัติการรับเข้าและต้นทุน
        </h2>
        {(receipts.data ?? []).length === 0 ? (
          <p className="text-base text-muted-foreground">ยังไม่มีการรับเข้า</p>
        ) : (
          <div className="relative overflow-x-auto rounded-xl border border-border bg-card">
            <table className="w-full min-w-[40rem] text-left text-[14px]">
              <caption className="sr-only">ประวัติการรับเข้าและต้นทุน</caption>
              <thead>
                <tr className="bg-muted text-[13px] font-semibold">
                  <th scope="col" className="px-3 py-2.5">
                    เวลา
                  </th>
                  <th scope="col" className="px-3 py-2.5">
                    เอกสาร
                  </th>
                  <th scope="col" className="px-3 py-2.5">
                    ล็อต
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right">
                    จำนวน ({unit})
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right">
                    ต้นทุน/{unit}
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right">
                    มูลค่า (บาท)
                  </th>
                </tr>
              </thead>
              <tbody>
                {(receipts.data ?? []).map((row) => (
                  <tr key={row.id} className="border-t border-border">
                    <td className="px-3 py-2.5">
                      {formatDateTime(row.created_at)}
                    </td>
                    <td className="px-3 py-2.5 font-mono">
                      {docNo.get(row.reference_id ?? "") ?? "-"}
                    </td>
                    <td className="px-3 py-2.5 font-mono">
                      {row.lots?.lot_no ?? "-"}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      +{row.qty_change.toLocaleString("th-TH")}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {row.unit_cost === null ? (
                        <StatusBadge status="cost.missing" />
                      ) : (
                        formatUnitCost(row.unit_cost)
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {formatAmount(row.value_change)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-[22px] font-semibold">การปรับต้นทุน</h2>
        {(revaluations.data ?? []).length === 0 ? (
          <p className="text-base text-muted-foreground">ยังไม่เคยปรับต้นทุน</p>
        ) : (
          <ul className="flex flex-col gap-2" data-testid="revaluations">
            {(revaluations.data ?? []).map((row) => (
              <li
                key={row.id}
                className="rounded-md border border-border bg-card p-3 text-base"
              >
                <p className="font-semibold">
                  {formatDateTime(row.created_at)}
                  {row.lots?.lot_no ? ` · ล็อต ${row.lots.lot_no}` : ""} ·{" "}
                  {row.old_avg === null
                    ? "ไม่ทราบ"
                    : formatUnitCost(row.old_avg)}{" "}
                  → {formatUnitCost(row.new_avg)} บาท/{unit}
                </p>
                <p className="text-muted-foreground">
                  {row.qty_at_time.toLocaleString("th-TH")} {unit} ·
                  มูลค่าเปลี่ยน {formatAmount(row.value_change)} บาท · เหตุผล:{" "}
                  {row.reason}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
