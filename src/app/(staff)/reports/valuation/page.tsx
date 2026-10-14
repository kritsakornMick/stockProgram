import { CoinsIcon } from "lucide-react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";

import { EmptyState } from "@/components/empty-state";
import { ExportButton } from "@/components/export-button";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { listCustomerOptions } from "@/features/customers/queries";
import { ReportFilterForm } from "@/features/stock/components/report-filter-form";
import { createGuardedClient } from "@/lib/auth";
import { formatBbd } from "@/lib/dates";
import { logger } from "@/lib/logger";
import { formatAmount, formatUnitCost } from "@/lib/money";
import type { Database } from "@/types/database";
import { bangkokDateString } from "@/lib/report-dates";
import { dateParam, uuidParam, type RawParams } from "@/lib/search-params";

export const metadata: Metadata = {
  title: "สต็อกคงเหลือ · Pinnacle Express",
};

async function Valuation({ params }: { params: RawParams }) {
  await connection();
  const today = bangkokDateString();
  const asOf = dateParam(params.asof, today);
  const customerId = uuidParam(params.customer);
  const customers = await listCustomerOptions({ activeOnly: false });
  const supabase = await createGuardedClient(["admin", "staff"]);
  const { data, error } = await supabase.rpc("report_stock_valuation", {
    p_customer_id: customerId || undefined,
    p_as_of: asOf,
  });
  if (error) logger.error("reports.valuation_failed", error);
  const query = new URLSearchParams({ asof: asOf });
  if (customerId) query.set("customer", customerId);

  return (
    <>
      <ReportFilterForm
        action="/reports/valuation"
        customers={customers}
        customerId={customerId}
        allowAllCustomers
        asOf={asOf}
      />
      {error ? (
        <EmptyState
          icon={CoinsIcon}
          title="โหลดรายงานไม่สำเร็จ กรุณาลองใหม่อีกครั้ง"
        />
      ) : (
        <ValuationTable
          rows={data}
          exportHref={`/api/reports/valuation?${query}`}
        />
      )}
    </>
  );
}

function ValuationTable({
  rows,
  exportHref,
}: {
  rows: Database["public"]["Functions"]["report_stock_valuation"]["Returns"];
  exportHref: string;
}) {
  const body = rows.filter((row) => row.row_kind === "row");
  const total = rows.find((row) => row.row_kind === "total");
  if (body.length === 0) {
    return <EmptyState icon={CoinsIcon} title="ไม่มีสต็อกในวันที่เลือก" />;
  }
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-base" data-testid="valuation-totals">
          มูลค่ารวม{" "}
          <strong className="tabular-nums" data-testid="valuation-total">
            {formatAmount(total?.total_value_thb)}
          </strong>{" "}
          บาท
          {total && Number(total.lots_without_cost) > 0
            ? ` · ไม่มีต้นทุน ${Number(total.lots_without_cost).toLocaleString("th-TH")} ล็อต (ยังไม่รวมในมูลค่า)`
            : ""}
        </p>
        <ExportButton href={exportHref} />
      </div>
      <div className="relative overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full min-w-[56rem] text-left text-[14px]">
          <caption className="sr-only">มูลค่าสต็อก</caption>
          <thead>
            <tr className="sticky top-0 bg-muted text-[13px] font-semibold">
              <th scope="col" className="px-3 py-2.5">
                รหัสสินค้า
              </th>
              <th scope="col" className="px-3 py-2.5">
                ชื่อสินค้า
              </th>
              <th scope="col" className="px-3 py-2.5">
                ล็อต / BBD
              </th>
              <th scope="col" className="px-3 py-2.5 text-right">
                คงเหลือ (EA)
              </th>
              <th scope="col" className="px-3 py-2.5 text-right">
                ชำรุด (EA)
              </th>
              <th scope="col" className="px-3 py-2.5 text-right">
                ต้นทุนเฉลี่ย/EA
              </th>
              <th scope="col" className="px-3 py-2.5 text-right">
                มูลค่า (บาท)
              </th>
            </tr>
          </thead>
          <tbody>
            {body.map((row, index) => (
              <tr key={index} className="border-t border-border">
                <td className="px-3 py-2.5 font-mono font-semibold whitespace-nowrap">
                  {row.sku}
                </td>
                <td className="px-3 py-2.5">{row.product_name}</td>
                <td className="px-3 py-2.5 font-mono whitespace-nowrap">
                  {row.lot_no ?? "-"}
                  {row.bbd ? ` · ${formatBbd(row.bbd)}` : ""}
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums">
                  {Number(row.qty_ea).toLocaleString("th-TH")}
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums">
                  {Number(row.qty_damaged_ea).toLocaleString("th-TH")}
                </td>
                {row.no_cost ? (
                  <td colSpan={2} className="px-3 py-2.5 text-right">
                    <StatusBadge status="cost.missing" />
                  </td>
                ) : (
                  <>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {formatUnitCost(row.avg_unit_cost)}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {formatAmount(row.total_value_thb)}
                    </td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
          {total ? (
            <tfoot>
              <tr className="border-t-2 border-border bg-muted font-semibold">
                <td colSpan={3} className="px-3 py-2.5 text-right">
                  รวม
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums">
                  {Number(total.qty_ea).toLocaleString("th-TH")}
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums">
                  {Number(total.qty_damaged_ea).toLocaleString("th-TH")}
                </td>
                <td className="px-3 py-2.5" />
                <td className="px-3 py-2.5 text-right tabular-nums">
                  {formatAmount(total.total_value_thb)}
                </td>
              </tr>
            </tfoot>
          ) : null}
        </table>
      </div>
    </div>
  );
}

export default function ValuationPage(props: PageProps<"/reports/valuation">) {
  return (
    <>
      <PageHeader title="สต็อกคงเหลือ" backHref="/reports" backLabel="รายงาน" />
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <ValuationFromParams searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}

async function ValuationFromParams({
  searchParams,
}: {
  searchParams: PageProps<"/reports/valuation">["searchParams"];
}) {
  return <Valuation params={await searchParams} />;
}
