import { PrinterIcon } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";

import { LinkButton } from "@/components/link-button";
import { PageHeader } from "@/components/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import {
  InvoiceLines,
  InvoiceTotals,
} from "@/features/billing/components/invoice-lines";
import { loadPortalInvoice } from "@/features/billing/queries";
import { PortalNav } from "@/features/portal/components/portal-nav";
import { periodLabel } from "@/lib/billing";
import { formatDate } from "@/lib/dates";
import { uuid } from "@/lib/zod-helpers";

export const metadata: Metadata = {
  title: "ใบแจ้งค่าบริการ · Pinnacle Express",
};

// One finalized invoice of the merchant, with the lines and the day-by-day drill-down. Another
// merchant's invoice, a draft or a voided one is not visible to the merchant (row-level security),
// so its id gives the Thai 404.
async function PortalInvoice({
  params,
}: {
  params: PageProps<"/portal/invoices/[id]">["params"];
}) {
  await connection();
  const { id } = await params;
  if (!uuid.safeParse(id).success) notFound();
  const loaded = await loadPortalInvoice(id);
  if (!loaded) notFound();
  const { invoice, lines } = loaded;
  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-wrap items-start justify-between gap-4 rounded-xl border border-border bg-card p-4">
        <div className="flex flex-col gap-1">
          <p className="font-mono text-xl font-bold" data-testid="invoice-no">
            {invoice.invoiceNo}
          </p>
          <p className="text-base">
            ประจำเดือน {periodLabel(invoice.periodMonth)} · ออกเมื่อ{" "}
            {formatDate(invoice.finalizedAt)}
          </p>
          <p className="text-[14px] text-muted-foreground">
            เอกสารนี้ไม่ใช่ใบกำกับภาษี
          </p>
        </div>
        <LinkButton
          href={`/portal/invoices/${id}/print`}
          variant="secondary"
          data-testid="invoice-print"
        >
          <PrinterIcon aria-hidden="true" />
          พิมพ์
        </LinkButton>
      </section>
      <section className="flex flex-col gap-3">
        <h2 className="text-xl font-semibold">รายการค่าบริการ</h2>
        <InvoiceLines lines={lines} />
        <InvoiceTotals invoice={invoice} />
      </section>
    </div>
  );
}

export default function PortalInvoicePage(
  props: PageProps<"/portal/invoices/[id]">,
) {
  return (
    <>
      <PageHeader
        title="ใบแจ้งค่าบริการ"
        backHref="/portal/invoices"
        backLabel="ค่าบริการ"
        className="mb-2"
      />
      <PortalNav active="invoices" />
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <PortalInvoice params={props.params} />
      </Suspense>
    </>
  );
}
