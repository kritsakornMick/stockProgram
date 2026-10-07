import { connection } from "next/server";
import { FileSpreadsheetIcon, SearchIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { EmptyState } from "@/components/empty-state";
import { ExportButton } from "@/components/export-button";
import { NativeSelect } from "@/components/form-controls";
import { AutoRefreshToggle } from "@/components/live-refresh";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { listCustomerOptions } from "@/features/customers/queries";
import { PresetLinks } from "@/features/stock/components/preset-links";
import { createGuardedClient } from "@/lib/auth";
import { formatBbd, formatDateCe } from "@/lib/dates";
import { logger } from "@/lib/logger";
import {
  bangkokDateString,
  daysBetween,
  resolvePreset,
} from "@/lib/report-dates";
import {
  dateParam,
  oneOf,
  textParam,
  uuidParam,
  type RawParams,
} from "@/lib/search-params";
import { formatPackQty } from "@/lib/uom";
import { cn } from "@/lib/utils";

export const metadata: Metadata = {
  title: "รายงานลูกค้า · Pinnacle Express",
};

const SHOWN_ROWS = 500;

const TYPE_LABELS: Record<string, string> = {
  receive: "รับเข้า",
  issue: "ส่งออก",
  adjust: "ปรับยอด",
  import: "ตั้งต้น",
};

// Column headers are English with Thai underneath: the first client reads English report fields.
function Th({ en, th, right }: { en: string; th: string; right?: boolean }) {
  return (
    <th
      scope="col"
      className={cn("px-3 py-2.5 align-bottom", right && "text-right")}
    >
      <span className="block text-[13px] font-semibold">{en}</span>
      <span className="block text-[12px] font-normal text-muted-foreground">
        {th}
      </span>
    </th>
  );
}

function filtersOf(params: RawParams) {
  const defaults = resolvePreset("this-week");
  return {
    tab: oneOf(params.tab, ["movement", "stock"] as const, "movement"),
    customerId: uuidParam(params.customer),
    from: dateParam(params.from, defaults.from),
    to: dateParam(params.to, defaults.to),
    activity: textParam(params.activity, 200),
    kind: oneOf(params.kind, ["all", "receive", "issue"] as const, "all"),
    asOf: dateParam(params.asOf, bangkokDateString()),
  };
}

async function MovementReport({ params }: { params: RawParams }) {
  // The default date range depends on the current time.
  await connection();
  const filters = filtersOf(params);
  if (!filters.customerId) {
    return (
      <EmptyState
        icon={FileSpreadsheetIcon}
        title="เลือกเจ้าของสินค้าเพื่อดูรายงาน"
      />
    );
  }
  const range = daysBetween(filters.from, filters.to);
  if (range === null || range < 0 || range > 365) {
    return (
      <EmptyState
        icon={FileSpreadsheetIcon}
        title="ช่วงวันที่ไม่ถูกต้อง (ต้องไม่เกิน 366 วัน และวันเริ่มต้องไม่เกินวันสิ้นสุด)"
      />
    );
  }

  const supabase = await createGuardedClient(["admin", "staff"]);
  const { data, error } = await supabase
    .rpc("report_client_movements", {
      p_customer_id: filters.customerId,
      p_from: filters.from,
      p_to: filters.to,
      p_activity_ref: filters.activity || undefined,
      p_kind: filters.kind,
    })
    .range(0, SHOWN_ROWS - 1);
  if (error) {
    logger.error("reports.client_movements_failed", error);
    return (
      <EmptyState
        icon={FileSpreadsheetIcon}
        title="โหลดรายงานไม่สำเร็จ กรุณาลองใหม่อีกครั้ง"
      />
    );
  }
  if (data.length === 0) {
    return (
      <EmptyState
        icon={FileSpreadsheetIcon}
        title="ไม่มีรายการในช่วงวันที่ที่เลือก"
      />
    );
  }

  const query = new URLSearchParams({
    customer: filters.customerId,
    from: filters.from,
    to: filters.to,
    kind: filters.kind,
  });
  if (filters.activity) query.set("activity", filters.activity);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-base text-muted-foreground">
          {data.length >= SHOWN_ROWS
            ? `แสดง ${SHOWN_ROWS.toLocaleString("th-TH")} แถวแรก ส่งออก Excel เพื่อดูทั้งหมด`
            : `${data.length.toLocaleString("th-TH")} แถว`}
        </p>
        <ExportButton href={`/api/reports/client/movements?${query}`} />
      </div>
      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <table
          className="w-full min-w-[80rem] text-left text-[14px]"
          data-testid="client-movements"
        >
          <caption className="sr-only">Stock Movement Report</caption>
          <thead>
            <tr className="bg-muted">
              <Th en="Material Code" th="รหัสสินค้า" />
              <Th en="Material Description" th="ชื่อสินค้า" />
              <Th en="BBD" th="วันหมดอายุ" />
              <Th en="Qty in EA" th="จำนวน (EA)" right />
              <Th en="Activity" th="กิจกรรม" />
              <Th en="Date of receive" th="วันที่รับ" />
              <Th
                en="Invoice number from the brand owner"
                th="เลขที่ Invoice เจ้าของสินค้า"
              />
              <Th en="Date of delivery" th="วันที่ส่ง" />
              <Th en="Delivery document" th="เอกสารการส่ง" />
              <Th en="Document No." th="เลขที่เอกสาร" />
              <Th en="Type" th="ประเภท" />
              <Th en="Location" th="ตำแหน่ง" />
              <Th en="By" th="ผู้ทำรายการ" />
            </tr>
          </thead>
          <tbody>
            {data.map((row, index) => (
              <tr
                key={index}
                className="border-t border-border"
                data-doc-type={row.doc_type}
              >
                <td className="px-3 py-2 font-mono font-semibold">
                  {row.material_code}
                </td>
                <td className="px-3 py-2">{row.material_description}</td>
                <td className="px-3 py-2">{formatBbd(row.bbd)}</td>
                <td
                  className={cn(
                    "px-3 py-2 text-right font-semibold tabular-nums",
                    row.qty_ea < 0
                      ? "text-danger-soft-foreground"
                      : "text-success-soft-foreground",
                  )}
                >
                  {row.qty_ea > 0 ? "+" : "−"}
                  {Math.abs(row.qty_ea).toLocaleString("th-TH")}
                </td>
                <td className="px-3 py-2">{row.activity ?? "-"}</td>
                <td className="px-3 py-2">{formatDateCe(row.received_date)}</td>
                <td className="px-3 py-2 font-mono">{row.invoice_no ?? "-"}</td>
                <td className="px-3 py-2">
                  {formatDateCe(row.delivered_date)}
                </td>
                <td className="px-3 py-2 font-mono">
                  {row.delivery_doc_no ?? "-"}
                </td>
                <td className="px-3 py-2 font-mono">{row.doc_no ?? "-"}</td>
                <td className="px-3 py-2">
                  {TYPE_LABELS[row.doc_type] ?? row.doc_type}
                </td>
                <td className="px-3 py-2 font-mono">{row.location_code}</td>
                <td className="px-3 py-2">{row.actor_name ?? "-"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

async function StockReport({ params }: { params: RawParams }) {
  await connection();
  const filters = filtersOf(params);
  if (!filters.customerId) {
    return (
      <EmptyState
        icon={FileSpreadsheetIcon}
        title="เลือกเจ้าของสินค้าเพื่อดูรายงาน"
      />
    );
  }
  const supabase = await createGuardedClient(["admin", "staff"]);
  const { data, error } = await supabase
    .rpc("report_client_stock", {
      p_customer_id: filters.customerId,
      p_as_of: filters.asOf,
    })
    .range(0, SHOWN_ROWS - 1);
  if (error) {
    logger.error("reports.client_stock_failed", error);
    return (
      <EmptyState
        icon={FileSpreadsheetIcon}
        title="โหลดรายงานไม่สำเร็จ กรุณาลองใหม่อีกครั้ง"
      />
    );
  }
  if (data.length === 0) {
    return (
      <EmptyState
        icon={FileSpreadsheetIcon}
        title="ไม่มีสต็อก ณ วันที่ที่เลือก"
      />
    );
  }
  const total = data.reduce((sum, row) => sum + row.qty_ea, 0);
  const query = new URLSearchParams({
    customer: filters.customerId,
    asOf: filters.asOf,
  });

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-base">
          ณ สิ้นวันที่ {formatDateCe(filters.asOf)} · รวมพร้อมขาย{" "}
          <strong className="tabular-nums">
            {total.toLocaleString("th-TH")}
          </strong>{" "}
          ชิ้น
        </p>
        <ExportButton href={`/api/reports/client/stock?${query}`} />
      </div>
      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <table
          className="w-full min-w-[48rem] text-left text-[14px]"
          data-testid="client-stock"
        >
          <caption className="sr-only">Stock Amount Report</caption>
          <thead>
            <tr className="bg-muted">
              <Th en="Material Code" th="รหัสสินค้า" />
              <Th en="Material Description" th="ชื่อสินค้า" />
              <Th en="Lot No." th="เลขล็อต" />
              <Th en="BBD" th="วันหมดอายุ" />
              <Th en="Qty in EA" th="จำนวน (EA)" right />
              <Th en="Qty in packs" th="จำนวนเป็นลัง" right />
              <Th en="Damaged (EA)" th="ชำรุด (EA)" right />
            </tr>
          </thead>
          <tbody>
            {data.map((row, index) => (
              <tr key={index} className="border-t border-border">
                <td className="px-3 py-2 font-mono font-semibold">
                  {row.material_code}
                </td>
                <td className="px-3 py-2">{row.material_description}</td>
                <td className="px-3 py-2 font-mono">{row.lot_no ?? "-"}</td>
                <td className="px-3 py-2">{formatBbd(row.bbd)}</td>
                <td className="px-3 py-2 text-right font-semibold tabular-nums">
                  {row.qty_ea.toLocaleString("th-TH")}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {formatPackQty(
                    row.qty_ea,
                    { uom: row.pack_uom, perUnit: row.pack_qty_per_unit },
                    row.unit,
                  )}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {row.qty_damaged_ea > 0
                    ? row.qty_damaged_ea.toLocaleString("th-TH")
                    : "-"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

async function Controls({ params }: { params: RawParams }) {
  await connection();
  const customers = await listCustomerOptions({ activeOnly: false });
  const filters = filtersOf(params);
  const keep: Record<string, string> = { tab: filters.tab };
  if (filters.customerId) keep.customer = filters.customerId;
  if (filters.activity) keep.activity = filters.activity;
  if (filters.kind !== "all") keep.kind = filters.kind;

  return (
    <div className="mb-4 flex flex-col gap-4">
      <nav aria-label="ชนิดรายงาน" className="flex gap-2">
        {(
          [
            ["movement", "Stock Movement Report"],
            ["stock", "Stock Amount Report"],
          ] as const
        ).map(([tab, label]) => {
          const query = new URLSearchParams({ ...keep, tab });
          return (
            <Link
              key={tab}
              href={`/reports/client?${query}`}
              prefetch={false}
              aria-current={filters.tab === tab ? "page" : undefined}
              className={cn(
                "inline-flex min-h-11 items-center rounded-md border px-4 text-base font-semibold",
                filters.tab === tab
                  ? "border-foreground bg-charcoal text-background"
                  : "border-border bg-card hover:bg-muted",
              )}
            >
              {label}
            </Link>
          );
        })}
      </nav>

      {filters.tab === "movement" ? (
        <PresetLinks
          basePath="/reports/client"
          params={keep}
          from={filters.from}
          to={filters.to}
          now={new Date()}
        />
      ) : null}

      <form
        method="get"
        action="/reports/client"
        className="grid gap-3 rounded-xl border border-border bg-card p-4 md:grid-cols-3 lg:grid-cols-[1.4fr_1fr_1fr_1fr_1fr_auto] lg:items-end"
      >
        <input type="hidden" name="tab" value={filters.tab} />
        <label className="flex flex-col gap-1.5 text-base font-semibold">
          เจ้าของสินค้า
          <NativeSelect name="customer" defaultValue={filters.customerId}>
            <option value="">เลือกเจ้าของสินค้า</option>
            {customers.map((customer) => (
              <option key={customer.id} value={customer.id}>
                {customer.code} · {customer.name}
              </option>
            ))}
          </NativeSelect>
        </label>
        {filters.tab === "movement" ? (
          <>
            <label className="flex flex-col gap-1.5 text-base font-semibold">
              ตั้งแต่วันที่
              <Input name="from" type="date" defaultValue={filters.from} />
            </label>
            <label className="flex flex-col gap-1.5 text-base font-semibold">
              ถึงวันที่
              <Input name="to" type="date" defaultValue={filters.to} />
            </label>
            <label className="flex flex-col gap-1.5 text-base font-semibold">
              กิจกรรม
              <Input
                name="activity"
                defaultValue={filters.activity}
                autoComplete="off"
              />
            </label>
            <label className="flex flex-col gap-1.5 text-base font-semibold">
              ประเภท
              <NativeSelect name="kind" defaultValue={filters.kind}>
                <option value="all">ทั้งหมด</option>
                <option value="receive">รับเข้า</option>
                <option value="issue">ส่งออก</option>
              </NativeSelect>
            </label>
          </>
        ) : (
          <label className="flex flex-col gap-1.5 text-base font-semibold">
            ณ สิ้นวันที่
            <Input name="asOf" type="date" defaultValue={filters.asOf} />
          </label>
        )}
        <Button type="submit" variant="secondary">
          <SearchIcon aria-hidden="true" />
          แสดงรายงาน
        </Button>
      </form>
    </div>
  );
}

async function ControlsFromParams({
  searchParams,
}: {
  searchParams: PageProps<"/reports/client">["searchParams"];
}) {
  return <Controls params={await searchParams} />;
}

async function ReportFromParams({
  searchParams,
}: {
  searchParams: PageProps<"/reports/client">["searchParams"];
}) {
  await connection();
  const params = await searchParams;
  return filtersOf(params).tab === "stock" ? (
    <StockReport params={params} />
  ) : (
    <MovementReport params={params} />
  );
}

export default function ClientReportPage(props: PageProps<"/reports/client">) {
  return (
    <>
      <PageHeader
        title="รายงานลูกค้า"
        description="รายงานรูปแบบที่เจ้าของสินค้าใช้ (รายสัปดาห์ รายเดือน และรายงานหลังส่งสินค้า) ส่งออกเป็น Excel ได้"
      />
      <AutoRefreshToggle
        liveKey="client-report"
        subscriptions={[
          { table: "stock_levels" },
          { table: "inbound_receipts" },
          { table: "outbound_issues" },
        ]}
      />
      <Suspense fallback={<Skeleton className="mb-4 h-48 w-full" />}>
        <ControlsFromParams searchParams={props.searchParams} />
      </Suspense>
      <Suspense fallback={<Skeleton className="h-64 w-full" />}>
        <ReportFromParams searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}
