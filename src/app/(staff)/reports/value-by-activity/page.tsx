import { CoinsIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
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
import { formatDate } from "@/lib/dates";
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
  title: "มูลค่าเบิกออกตามกิจกรรม · Pinnacle Express",
};

async function Report({ params }: { params: RawParams }) {
  await connection();
  const defaults = resolvePreset("this-month");
  const from = dateParam(params.from, defaults.from);
  const to = dateParam(params.to, defaults.to);
  const customers = await listCustomerOptions({ activeOnly: false });
  const customerId = uuidParam(params.customer) || (customers[0]?.id ?? "");
  const activity = textParam(params.activity, 200);
  const drill = params.drill === "1";
  const range = daysBetween(from, to);

  const filters = (
    <>
      <PresetLinks
        basePath="/reports/value-by-activity"
        params={customerId ? { customer: customerId } : {}}
        from={from}
        to={to}
        now={new Date()}
      />
      <ReportFilterForm
        action="/reports/value-by-activity"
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
  const [summary, documents] = await Promise.all([
    supabase.rpc("report_value_by_activity", {
      p_customer_id: customerId,
      p_from: from,
      p_to: to,
    }),
    drill
      ? supabase.rpc("report_value_by_activity_documents", {
          p_customer_id: customerId,
          p_from: from,
          p_to: to,
          p_activity: activity || undefined,
        })
      : Promise.resolve(null),
  ]);
  if (summary.error) {
    logger.error("reports.value_by_activity_failed", summary.error);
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
  const rows = summary.data.filter((row) => row.row_kind === "row");
  const total = summary.data.find((row) => row.row_kind === "total");
  const exportQuery = new URLSearchParams({ customer: customerId, from, to });
  const base = new URLSearchParams(exportQuery);

  return (
    <>
      {filters}
      {rows.length === 0 ? (
        <EmptyState icon={CoinsIcon} title="ไม่มีการเบิกออกในช่วงวันที่นี้" />
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-base">
              มูลค่าเบิกออกรวม{" "}
              <strong className="tabular-nums" data-testid="activity-total">
                {formatAmount(total?.value_thb)}
              </strong>{" "}
              บาท
              {total && Number(total.rows_without_cost) > 0
                ? ` · มี ${Number(total.rows_without_cost).toLocaleString("th-TH")} รายการที่ไม่มีต้นทุน (ยังไม่รวมในมูลค่า)`
                : ""}
            </p>
            <ExportButton
              href={`/api/reports/value-by-activity?${exportQuery}`}
            />
          </div>
          <div className="relative overflow-x-auto rounded-xl border border-border bg-card">
            <table
              className="w-full min-w-[40rem] text-left text-[14px]"
              data-testid="activity-table"
            >
              <caption className="sr-only">มูลค่าเบิกออกตามกิจกรรม</caption>
              <thead>
                <tr className="bg-muted text-[13px] font-semibold">
                  <th scope="col" className="px-3 py-2.5">
                    กิจกรรม / แคมเปญ
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right">
                    เบิกออก (EA)
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right">
                    มูลค่า (บาท)
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right">
                    เอกสาร
                  </th>
                  <th scope="col" className="px-3 py-2.5">
                    <span className="sr-only">ดูเอกสาร</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const link = new URLSearchParams(base);
                  link.set("drill", "1");
                  if (row.activity) link.set("activity", row.activity);
                  return (
                    <tr
                      key={row.activity ?? "(none)"}
                      className="border-t border-border"
                    >
                      <td className="px-3 py-2.5">
                        {row.activity ?? (
                          <span className="text-muted-foreground">
                            (ไม่ระบุกิจกรรม)
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        {Number(row.issued_ea).toLocaleString("th-TH")}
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
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        {Number(row.documents).toLocaleString("th-TH")}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <Link
                          href={`/reports/value-by-activity?${link}`}
                          prefetch={false}
                          className="inline-flex min-h-11 items-center text-base font-medium text-info hover:underline"
                        >
                          ดูเอกสาร
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {drill && documents?.data ? (
        <section
          className="mt-6 flex flex-col gap-3"
          data-testid="activity-documents"
        >
          <h2 className="text-[22px] font-semibold">
            ใบเบิกของกิจกรรม {activity || "(ไม่ระบุ)"}
          </h2>
          <ul className="flex flex-col gap-2">
            {documents.data.map((doc) => (
              <li
                key={doc.issue_id}
                className="flex flex-wrap justify-between gap-2 rounded-md border border-border bg-card p-3 text-base"
              >
                <Link
                  href={`/issues/${doc.issue_id}`}
                  className="font-mono font-semibold text-info hover:underline"
                >
                  {doc.issue_no}
                </Link>
                <span>{formatDate(doc.delivered_date)}</span>
                <span className="tabular-nums">
                  {Number(doc.issued_ea).toLocaleString("th-TH")} EA ·{" "}
                  {formatAmount(doc.value_thb)} บาท
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}

async function ReportFromParams({
  searchParams,
}: {
  searchParams: PageProps<"/reports/value-by-activity">["searchParams"];
}) {
  return <Report params={await searchParams} />;
}

export default function ValueByActivityPage(
  props: PageProps<"/reports/value-by-activity">,
) {
  return (
    <>
      <PageHeader
        title="มูลค่าเบิกออกตามกิจกรรม"
        backHref="/reports"
        backLabel="รายงาน"
      />
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <ReportFromParams searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}
