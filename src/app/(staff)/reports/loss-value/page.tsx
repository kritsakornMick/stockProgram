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
import { PresetLinks } from "@/features/stock/components/preset-links";
import { ReportFilterForm } from "@/features/stock/components/report-filter-form";
import { createGuardedClient } from "@/lib/auth";
import { logger } from "@/lib/logger";
import { formatAmount } from "@/lib/money";
import { daysBetween, resolvePreset } from "@/lib/report-dates";
import { dateParam, uuidParam, type RawParams } from "@/lib/search-params";

export const metadata: Metadata = {
  title: "มูลค่าเสียหาย/สูญหาย · Pinnacle Express",
};

const REASON_LABELS: Record<string, string> = {
  damaged: "ชำรุดเสียหาย",
  lost: "สูญหาย",
  count_mismatch: "นับแล้วไม่ตรง",
};

async function Report({ params }: { params: RawParams }) {
  await connection();
  const defaults = resolvePreset("this-month");
  const from = dateParam(params.from, defaults.from);
  const to = dateParam(params.to, defaults.to);
  const customers = await listCustomerOptions({ activeOnly: false });
  const customerId = uuidParam(params.customer) || (customers[0]?.id ?? "");
  const range = daysBetween(from, to);

  const filters = (
    <>
      <PresetLinks
        basePath="/reports/loss-value"
        params={customerId ? { customer: customerId } : {}}
        from={from}
        to={to}
        now={new Date()}
      />
      <ReportFilterForm
        action="/reports/loss-value"
        customers={customers}
        customerId={customerId}
        range={{ from, to }}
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
  const { data, error } = await supabase.rpc("report_loss_value", {
    p_customer_id: customerId,
    p_from: from,
    p_to: to,
  });
  if (error) {
    logger.error("reports.loss_value_failed", error);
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
  const total = data.find((row) => row.row_kind === "total");
  const detail = data.filter((row) => row.row_kind !== "total");
  const query = new URLSearchParams({ customer: customerId, from, to });

  return (
    <>
      {filters}
      {detail.length === 0 ? (
        <EmptyState
          icon={CoinsIcon}
          title="ไม่มีรายการชำรุด สูญหาย หรือนับไม่ตรงในช่วงวันที่นี้"
        />
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-base">
              มูลค่าเสียหาย/สูญหายรวม{" "}
              <strong className="tabular-nums" data-testid="loss-total">
                {formatAmount(total?.value_thb)}
              </strong>{" "}
              บาท
            </p>
            <ExportButton href={`/api/reports/loss-value?${query}`} />
          </div>
          <div className="relative overflow-x-auto rounded-xl border border-border bg-card">
            <table
              className="w-full min-w-[40rem] text-left text-[14px]"
              data-testid="loss-table"
            >
              <caption className="sr-only">มูลค่าเสียหายและสูญหาย</caption>
              <thead>
                <tr className="bg-muted text-[13px] font-semibold">
                  <th scope="col" className="px-3 py-2.5">
                    เหตุผล
                  </th>
                  <th scope="col" className="px-3 py-2.5">
                    รหัสสินค้า
                  </th>
                  <th scope="col" className="px-3 py-2.5">
                    ชื่อสินค้า
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right">
                    จำนวน (EA)
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right">
                    มูลค่า (บาท)
                  </th>
                </tr>
              </thead>
              <tbody>
                {detail.map((row, index) => (
                  <tr
                    key={index}
                    className={
                      row.row_kind === "subtotal"
                        ? "border-t border-border bg-muted font-semibold"
                        : "border-t border-border"
                    }
                  >
                    <td className="px-3 py-2.5">
                      {REASON_LABELS[row.reason ?? ""] ?? row.reason}
                      {row.row_kind === "subtotal" ? " · รวม" : ""}
                    </td>
                    <td className="px-3 py-2.5 font-mono whitespace-nowrap">
                      {row.sku ?? ""}
                    </td>
                    <td className="px-3 py-2.5">{row.product_name ?? ""}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {Number(row.qty_ea).toLocaleString("th-TH")}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {formatAmount(row.value_thb)}
                      {Number(row.rows_without_cost) > 0 ? (
                        <>
                          {" "}
                          <StatusBadge status="cost.missing" />
                        </>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
              {total ? (
                <tfoot>
                  <tr className="border-t-2 border-border bg-muted font-semibold">
                    <td colSpan={3} className="px-3 py-2.5 text-right">
                      รวมทั้งหมด
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {Number(total.qty_ea).toLocaleString("th-TH")}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {formatAmount(total.value_thb)}
                    </td>
                  </tr>
                </tfoot>
              ) : null}
            </table>
          </div>
        </div>
      )}
    </>
  );
}

async function ReportFromParams({
  searchParams,
}: {
  searchParams: PageProps<"/reports/loss-value">["searchParams"];
}) {
  return <Report params={await searchParams} />;
}

export default function LossValuePage(props: PageProps<"/reports/loss-value">) {
  return (
    <>
      <PageHeader
        title="มูลค่าเสียหาย/สูญหาย"
        backHref="/reports"
        backLabel="รายงาน"
      />
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <ReportFromParams searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}
