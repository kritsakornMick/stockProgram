import { CoinsIcon } from "lucide-react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";

import { EmptyState } from "@/components/empty-state";
import { ExportButton } from "@/components/export-button";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { listCustomerOptions } from "@/features/customers/queries";
import { PresetLinks } from "@/features/stock/components/preset-links";
import { ReportFilterForm } from "@/features/stock/components/report-filter-form";
import { SalesChart } from "@/features/stock/components/sales-chart";
import { createGuardedClient } from "@/lib/auth";
import { logger } from "@/lib/logger";
import { formatAmount } from "@/lib/money";
import { daysBetween, resolvePreset } from "@/lib/report-dates";
import {
  dateParam,
  textParam,
  uuidParam,
  type RawParams,
} from "@/lib/search-params";

export const metadata: Metadata = {
  title: "ยอดขายตามสินค้า · Pinnacle Express",
};

async function Report({ params }: { params: RawParams }) {
  await connection();
  const defaults = resolvePreset("this-month");
  const from = dateParam(params.from, defaults.from);
  const to = dateParam(params.to, defaults.to);
  const customers = await listCustomerOptions({ activeOnly: false });
  const customerId = uuidParam(params.customer) || (customers[0]?.id ?? "");
  const activity = textParam(params.activity, 200);
  const range = daysBetween(from, to);

  const filters = (
    <>
      <PresetLinks
        basePath="/reports/sales"
        params={customerId ? { customer: customerId } : {}}
        from={from}
        to={to}
        now={new Date()}
      />
      <ReportFilterForm
        action="/reports/sales"
        customers={customers}
        customerId={customerId}
        range={{ from, to }}
        extra={
          <label className="flex flex-col gap-1.5 text-base font-semibold">
            กิจกรรม
            <Input
              name="activity"
              defaultValue={activity}
              placeholder="ชื่อกิจกรรม/แคมเปญ"
              autoComplete="off"
            />
          </label>
        }
      />
    </>
  );
  if (!customerId || range === null || range < 0 || range > 365) {
    return (
      <>
        {filters}
        <EmptyState
          icon={CoinsIcon}
          title="เลือกเจ้าของสินค้าและช่วงวันที่ (ไม่เกิน 366 วัน)"
        />
      </>
    );
  }

  const supabase = await createGuardedClient(["admin", "staff"]);
  const [byProduct, daily] = await Promise.all([
    supabase.rpc("report_sales_by_product", {
      p_customer_id: customerId,
      p_from: from,
      p_to: to,
      p_activity_ref: activity || undefined,
    }),
    supabase.rpc("report_sales_daily", {
      p_customer_id: customerId,
      p_from: from,
      p_to: to,
    }),
  ]);
  if (byProduct.error || daily.error) {
    logger.error("reports.sales_failed", byProduct.error ?? daily.error);
    return (
      <>
        {filters}
        <EmptyState
          icon={CoinsIcon}
          title="โหลดรายงานไม่สำเร็จ กรุณาลองใหม่อีกครั้ง"
        />
      </>
    );
  }
  const rows = byProduct.data.filter((row) => row.row_kind === "row");
  const total = byProduct.data.find((row) => row.row_kind === "total");
  const query = new URLSearchParams({ customer: customerId, from, to });
  if (activity) query.set("activity", activity);

  return (
    <>
      {filters}
      {rows.length === 0 ? (
        <EmptyState
          icon={CoinsIcon}
          title="ไม่มีการขาย/เบิกออกในช่วงวันที่นี้"
        />
      ) : (
        <div className="flex flex-col gap-5">
          <dl
            className="grid grid-cols-2 gap-3 md:grid-cols-4"
            data-testid="sales-totals"
          >
            <Total
              label="รายได้ (บาท)"
              id="sales-revenue"
              text={formatAmount(total?.revenue_thb)}
            />
            <Total
              label="ต้นทุน (บาท)"
              id="sales-cost"
              text={formatAmount(total?.cost_thb)}
            />
            <Total
              label="กำไรขั้นต้น (บาท)"
              id="sales-profit"
              text={formatAmount(total?.gross_profit_thb)}
            />
            <Total
              label="อัตรากำไร"
              id="sales-margin"
              text={
                total?.margin_pct === null || total?.margin_pct === undefined
                  ? "-"
                  : `${Number(total.margin_pct).toLocaleString("th-TH")}%`
              }
            />
          </dl>

          <SalesChart
            data={daily.data.map((point) => ({
              day: point.day,
              revenue: Number(point.revenue_thb),
              cost: Number(point.cost_thb),
            }))}
          />

          <div className="flex justify-end">
            <ExportButton href={`/api/reports/sales?${query}`} />
          </div>
          <div className="relative overflow-x-auto rounded-xl border border-border bg-card">
            <table
              className="w-full min-w-[56rem] text-left text-[14px]"
              data-testid="sales-table"
            >
              <caption className="sr-only">ยอดขายตามสินค้า</caption>
              <thead>
                <tr className="bg-muted text-[13px] font-semibold">
                  <th scope="col" className="px-3 py-2.5">
                    รหัสสินค้า
                  </th>
                  <th scope="col" className="px-3 py-2.5">
                    ชื่อสินค้า
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right">
                    ขาย (EA)
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right">
                    รายได้ (บาท)
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right">
                    ต้นทุน (บาท)
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right">
                    กำไรขั้นต้น (บาท)
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right">
                    กำไร %
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.product_id} className="border-t border-border">
                    <td className="px-3 py-2.5 font-mono font-semibold whitespace-nowrap">
                      {row.sku}
                    </td>
                    <td className="px-3 py-2.5">
                      {row.product_name}
                      {Number(row.rows_without_cost) > 0 ? (
                        <>
                          {" "}
                          <StatusBadge status="cost.missing" />
                        </>
                      ) : null}
                      {Number(row.rows_without_price) > 0 ? (
                        <>
                          {" "}
                          <StatusBadge status="price.missing" />
                        </>
                      ) : null}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {Number(row.qty_ea).toLocaleString("th-TH")}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {formatAmount(row.revenue_thb)}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {formatAmount(row.cost_thb)}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {formatAmount(row.gross_profit_thb)}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {row.margin_pct === null
                        ? "-"
                        : `${Number(row.margin_pct).toLocaleString("th-TH")}%`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}

function Total({
  label,
  id,
  text,
}: {
  label: string;
  id: string;
  text: string;
}) {
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <dt className="text-[13px] font-medium text-muted-foreground">{label}</dt>
      <dd className="text-2xl font-bold tabular-nums" data-testid={id}>
        {text}
      </dd>
    </div>
  );
}

async function ReportFromParams({
  searchParams,
}: {
  searchParams: PageProps<"/reports/sales">["searchParams"];
}) {
  return <Report params={await searchParams} />;
}

export default function SalesReportPage(props: PageProps<"/reports/sales">) {
  return (
    <>
      <PageHeader
        title="ยอดขายตามสินค้า"
        backHref="/reports"
        backLabel="รายงาน"
      />
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <ReportFromParams searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}
