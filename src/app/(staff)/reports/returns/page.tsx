import { Undo2Icon } from "lucide-react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";

import { EmptyState } from "@/components/empty-state";
import { ExportButton } from "@/components/export-button";
import { PageHeader } from "@/components/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { loadOrderReportFilters } from "@/features/orders/components/order-report-filters";
import { returnReasonLabel } from "@/features/orders/labels";
import { createGuardedClient } from "@/lib/auth";
import { logger } from "@/lib/logger";
import type { RawParams } from "@/lib/search-params";

export const metadata: Metadata = {
  title: "รายงานการรับคืน · Pinnacle Express",
};

async function Report({ params }: { params: RawParams }) {
  await connection();
  const filters = await loadOrderReportFilters(params, "/reports/returns");
  if (!filters.valid) {
    return (
      <>
        {filters.controls}
        <EmptyState
          icon={Undo2Icon}
          title="เลือกช่วงวันที่ให้ถูกต้อง (ไม่เกิน 366 วัน)"
        />
      </>
    );
  }
  const supabase = await createGuardedClient(["admin", "staff"]);
  const { data, error } = await supabase.rpc("report_returns", {
    p_from: filters.from,
    p_to: filters.to,
    p_customer_id: filters.customerId || undefined,
  });
  if (error) {
    logger.error("reports.returns_failed", error);
    return (
      <>
        {filters.controls}
        <EmptyState
          icon={Undo2Icon}
          title="โหลดรายงานไม่สำเร็จ กรุณาลองใหม่อีกครั้ง"
        />
      </>
    );
  }
  const reasons = data.filter((row) => row.row_kind === "reason");
  const total = data.find((row) => row.row_kind === "total");

  return (
    <>
      {filters.controls}
      {reasons.length === 0 ? (
        <EmptyState icon={Undo2Icon} title="ไม่มีการรับคืนในช่วงวันที่นี้" />
      ) : (
        <div className="flex flex-col gap-5">
          <dl
            className="grid grid-cols-2 gap-3 md:grid-cols-4"
            data-testid="returns-totals"
          >
            {[
              [
                "ครั้งที่รับคืน",
                "returns-count",
                Number(total?.returns_count ?? 0).toLocaleString("th-TH"),
              ],
              [
                "สภาพดี (ชิ้น)",
                "returns-good",
                Number(total?.units_good ?? 0).toLocaleString("th-TH"),
              ],
              [
                "ชำรุด (ชิ้น)",
                "returns-damaged",
                Number(total?.units_damaged ?? 0).toLocaleString("th-TH"),
              ],
              [
                "อัตราการตีกลับ",
                "returns-rate",
                total?.return_rate_pct === null ||
                total?.return_rate_pct === undefined
                  ? "-"
                  : `${Number(total.return_rate_pct).toLocaleString("th-TH")}%`,
              ],
            ].map(([label, id, text]) => (
              <div
                key={id}
                className="rounded-xl border border-border bg-card p-4"
              >
                <dt className="text-[13px] font-medium text-muted-foreground">
                  {label}
                </dt>
                <dd
                  className="text-2xl font-bold tabular-nums"
                  data-testid={id}
                >
                  {text}
                </dd>
              </div>
            ))}
          </dl>
          <div className="flex justify-end">
            <ExportButton href={`/api/reports/returns?${filters.query}`} />
          </div>
          <div className="relative overflow-x-auto rounded-xl border border-border bg-card">
            <table
              className="w-full min-w-[36rem] text-left text-[14px]"
              data-testid="returns-report"
            >
              <caption className="sr-only">การรับคืนตามเหตุผล</caption>
              <thead>
                <tr className="bg-muted text-[13px] font-semibold">
                  <th scope="col" className="px-3 py-2.5">
                    เหตุผล
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right">
                    ครั้ง
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right">
                    สภาพดี (ชิ้น)
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right">
                    ชำรุด (ชิ้น)
                  </th>
                </tr>
              </thead>
              <tbody>
                {reasons.map((row) => (
                  <tr key={row.reason} className="border-t border-border">
                    <td className="px-3 py-2.5">
                      {returnReasonLabel(row.reason ?? "")}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {Number(row.returns_count).toLocaleString("th-TH")}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {Number(row.units_good).toLocaleString("th-TH")}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {Number(row.units_damaged).toLocaleString("th-TH")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-sm text-muted-foreground">
            อัตราการตีกลับ = ออเดอร์ที่มีการรับคืนในช่วงนี้ ÷
            ออเดอร์ที่ส่งในช่วงนี้ (
            {Number(total?.returned_orders ?? 0).toLocaleString("th-TH")} ÷{" "}
            {Number(total?.shipped_orders ?? 0).toLocaleString("th-TH")})
          </p>
        </div>
      )}
    </>
  );
}

async function ReportFromParams({
  searchParams,
}: {
  searchParams: PageProps<"/reports/returns">["searchParams"];
}) {
  return <Report params={await searchParams} />;
}

export default function ReturnsReportPage(
  props: PageProps<"/reports/returns">,
) {
  return (
    <>
      <PageHeader
        title="รายงานการรับคืน"
        backHref="/reports"
        backLabel="รายงาน"
      />
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <ReportFromParams searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}
