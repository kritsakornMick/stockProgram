import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";

import { BILLING_HUB_TABS, HubTabs } from "@/components/hub-tabs";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { AdjustmentPanel } from "@/features/billing/components/adjustment-panel";
import { InvoiceActions } from "@/features/billing/components/invoice-actions";
import {
  InvoiceLines,
  InvoiceTotals,
} from "@/features/billing/components/invoice-lines";
import { loadAdminInvoice } from "@/features/billing/queries";
import { isMonthClosed, periodLabel } from "@/lib/billing";
import { formatDateTime } from "@/lib/dates";
import { bangkokDateString } from "@/lib/report-dates";
import { uuid } from "@/lib/zod-helpers";

export const metadata: Metadata = {
  title: "ใบแจ้งค่าบริการ · Pinnacle Express",
};

function Info({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-[13px] font-medium text-muted-foreground">{label}</dt>
      <dd className="text-base break-words">{children}</dd>
    </div>
  );
}

async function InvoiceView({
  params,
}: {
  params: PageProps<"/admin/billing/invoices/[id]">["params"];
}) {
  await connection();
  const { id } = await params;
  if (!uuid.safeParse(id).success) notFound();
  const loaded = await loadAdminInvoice(id);
  if (!loaded) notFound();
  const { invoice, lines, adjustments } = loaded;
  const closed = isMonthClosed(invoice.periodMonth, bangkokDateString());

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4">
        <div className="flex flex-wrap items-center gap-3">
          <StatusBadge status={`invoice.${invoice.status}`} />
          {invoice.status === "draft" && invoice.isPreview ? (
            <span className="text-base text-warning-soft-foreground">
              ตัวอย่างระหว่างเดือน
            </span>
          ) : null}
        </div>
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Info label="ร้านค้า">
            <span className="font-mono font-semibold">
              {invoice.customerCode}
            </span>{" "}
            {invoice.customerName}
          </Info>
          <Info label="ประจำเดือน">{periodLabel(invoice.periodMonth)}</Info>
          <Info label="เลขที่ใบแจ้ง">
            <span className="font-mono" data-testid="invoice-no">
              {invoice.invoiceNo ?? "ยังไม่มี (ออกตอนยืนยัน)"}
            </span>
          </Info>
          <Info label="คำนวณเมื่อ">{formatDateTime(invoice.generatedAt)}</Info>
          {invoice.finalizedAt ? (
            <Info label="ออกใบแจ้งเมื่อ">
              {formatDateTime(invoice.finalizedAt)}
            </Info>
          ) : null}
          {invoice.voidedAt ? (
            <Info label="ยกเลิกเมื่อ">
              {formatDateTime(invoice.voidedAt)} · {invoice.voidReason ?? ""}
            </Info>
          ) : null}
        </dl>
        {invoice.seller.sample && invoice.status === "draft" ? (
          <p
            className="rounded-md bg-warning-soft p-3 text-base text-warning-soft-foreground"
            data-testid="invoice-sample-profile"
          >
            ข้อมูลบริษัทในหัวใบแจ้งยังเป็นตัวอย่าง แก้ได้ที่ ตั้งค่า &gt;
            ข้อมูลบริษัท แล้วกด &quot;คำนวณใหม่&quot;
          </p>
        ) : null}
      </section>

      <InvoiceActions
        invoiceId={invoice.id}
        customerId={invoice.customerId}
        periodMonth={invoice.periodMonth}
        status={invoice.status}
        isPreview={invoice.isPreview}
        total={invoice.total}
        customerCode={invoice.customerCode}
        monthClosed={closed}
      />

      <section className="flex flex-col gap-3">
        <h2 className="text-xl font-semibold">รายการค่าบริการ</h2>
        <InvoiceLines lines={lines} />
        <InvoiceTotals invoice={invoice} />
      </section>

      {invoice.status === "draft" ? (
        <AdjustmentPanel invoiceId={invoice.id} adjustments={adjustments} />
      ) : adjustments.length > 0 ? (
        <section className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4">
          <h2 className="text-xl font-semibold">รายการปรับปรุง (เพิ่มเอง)</h2>
          <ul className="flex flex-col gap-1 text-base">
            {adjustments.map((adjustment) => (
              <li key={adjustment.id}>
                {adjustment.description} · {adjustment.reason}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

export default function InvoicePage(
  props: PageProps<"/admin/billing/invoices/[id]">,
) {
  return (
    <>
      <PageHeader
        title="ใบแจ้งค่าบริการ"
        backHref="/admin/billing"
        backLabel="ค่าบริการ"
        className="mb-2"
      />
      <HubTabs
        tabs={BILLING_HUB_TABS}
        active="invoices"
        label="หมวดค่าบริการ"
      />
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <InvoiceView params={props.params} />
      </Suspense>
    </>
  );
}
