import { ReceiptTextIcon, SearchIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";

import { DataTable, type Column } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { BILLING_HUB_TABS, HubTabs } from "@/components/hub-tabs";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  GenerateAllButton,
  GenerateDraftButton,
} from "@/features/billing/components/generate-buttons";
import { loadBillingMonth } from "@/features/billing/queries";
import type { BillingMonthRow } from "@/features/billing/types";
import { isMonthClosed, periodLabel, previousMonthKey } from "@/lib/billing";
import { formatDateTime } from "@/lib/dates";
import { formatAmount } from "@/lib/money";
import { bangkokDateString } from "@/lib/report-dates";
import { textParam, type RawParams } from "@/lib/search-params";

export const metadata: Metadata = {
  title: "ค่าบริการ · Pinnacle Express",
};

function columnsFor(month: string, closed: boolean): Column<BillingMonthRow>[] {
  return [
    {
      key: "customer",
      header: "ร้านค้า",
      cell: (row) => (
        <span className="flex flex-col items-end md:items-start">
          <span className="font-mono font-semibold">{row.customerCode}</span>
          <span className="text-[13px] text-muted-foreground">
            {row.customerName}
          </span>
        </span>
      ),
    },
    {
      key: "status",
      header: "สถานะ",
      cell: (row) =>
        row.invoice ? (
          <span
            className="flex flex-wrap items-center justify-end gap-1 md:justify-start"
            data-testid={`status-${row.customerCode}`}
          >
            <StatusBadge status={`invoice.${row.invoice.status}`} />
            {row.invoice.status === "draft" &&
            row.invoice.isPreview &&
            closed ? (
              <span className="text-[13px] text-warning-soft-foreground">
                คำนวณก่อนสิ้นเดือน
              </span>
            ) : null}
          </span>
        ) : (
          <span className="text-muted-foreground">ยังไม่ได้สร้าง</span>
        ),
    },
    {
      key: "no",
      header: "เลขที่",
      cell: (row) =>
        row.invoice?.invoiceNo ? (
          <Link
            href={`/admin/billing/invoices/${row.invoice.id}`}
            className="font-mono font-semibold text-info hover:underline"
          >
            {row.invoice.invoiceNo}
          </Link>
        ) : row.invoice ? (
          <Link
            href={`/admin/billing/invoices/${row.invoice.id}`}
            className="font-semibold text-info hover:underline"
            data-testid={`open-${row.customerCode}`}
          >
            เปิดฉบับร่าง
          </Link>
        ) : (
          "-"
        ),
    },
    {
      key: "total",
      header: "ยอดรวม (บาท)",
      cell: (row) =>
        row.invoice ? (
          <span data-testid={`total-${row.customerCode}`}>
            {formatAmount(row.invoice.total)}
          </span>
        ) : (
          "-"
        ),
      align: "right",
    },
    {
      key: "generated",
      header: "คำนวณเมื่อ",
      cell: (row) =>
        row.invoice ? formatDateTime(row.invoice.generatedAt) : "-",
    },
    {
      key: "action",
      header: "",
      cell: (row) =>
        row.invoice?.status === "finalized" ? null : (
          <GenerateDraftButton
            customerId={row.customerId}
            customerCode={row.customerCode}
            month={month}
            label={row.invoice ? "คำนวณใหม่" : "สร้างฉบับร่าง"}
          />
        ),
      align: "right",
    },
  ];
}

async function BillingMonth({ params }: { params: RawParams }) {
  await connection();
  const today = bangkokDateString();
  const requested = textParam(params.month, 7);
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(requested)
    ? requested
    : previousMonthKey(today);
  const closed = isMonthClosed(month, today);
  const { rows, failed } = await loadBillingMonth(`${month}-01`);
  const future = month > today.slice(0, 7);

  const finalized = rows.filter((row) => row.invoice?.status === "finalized");
  const drafts = rows.filter((row) => row.invoice?.status === "draft");

  return (
    <div className="flex flex-col gap-4">
      <form
        method="get"
        action="/admin/billing"
        className="flex flex-wrap items-end gap-3"
      >
        <label className="flex flex-col gap-1.5 text-base font-semibold">
          เดือนที่ออกใบแจ้ง
          <Input
            name="month"
            type="month"
            defaultValue={month}
            className="w-52"
            data-testid="billing-month"
          />
        </label>
        <Button type="submit" variant="secondary">
          <SearchIcon aria-hidden="true" />
          แสดง
        </Button>
      </form>

      <p className="text-base" data-testid="billing-summary">
        {periodLabel(`${month}-01`)}:{" "}
        {closed
          ? "เดือนนี้สิ้นสุดแล้ว ออกใบแจ้งจริงได้"
          : "เดือนนี้ยังไม่สิ้นสุด ดูตัวอย่างฉบับร่างได้ ออกใบแจ้งจริงได้หลังสิ้นเดือน"}{" "}
        · ออกใบแล้ว {finalized.length.toLocaleString("th-TH")} ร้าน · ฉบับร่าง{" "}
        {drafts.length.toLocaleString("th-TH")} ร้าน
      </p>

      {failed ? (
        <EmptyState
          icon={ReceiptTextIcon}
          title="โหลดรายการไม่สำเร็จ กรุณาลองใหม่อีกครั้ง"
        />
      ) : future ? (
        <EmptyState
          icon={ReceiptTextIcon}
          title="ยังไม่ถึงเดือนนี้ เลือกเดือนที่ผ่านมาแล้วหรือเดือนปัจจุบัน"
        />
      ) : rows.length === 0 ? (
        <EmptyState icon={ReceiptTextIcon} title="ยังไม่มีเจ้าของสินค้า" />
      ) : (
        <>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <GenerateAllButton month={month} />
            <p className="max-w-md text-sm text-muted-foreground">
              ร้านที่ออกใบแจ้งแล้วจะไม่ถูกคำนวณใหม่ (ต้องยกเลิกใบเดิมก่อน)
            </p>
          </div>
          <DataTable
            caption={`ใบแจ้งค่าบริการ ${periodLabel(`${month}-01`)}`}
            columns={columnsFor(month, closed)}
            rows={rows}
            getRowKey={(row) => row.customerId}
          />
        </>
      )}
    </div>
  );
}

async function BillingMonthFromParams({
  searchParams,
}: {
  searchParams: PageProps<"/admin/billing">["searchParams"];
}) {
  return <BillingMonth params={await searchParams} />;
}

export default function BillingPage(props: PageProps<"/admin/billing">) {
  return (
    <>
      <PageHeader title="ค่าบริการ" />
      <HubTabs
        tabs={BILLING_HUB_TABS}
        active="invoices"
        label="หมวดค่าบริการ"
      />
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <BillingMonthFromParams searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}
