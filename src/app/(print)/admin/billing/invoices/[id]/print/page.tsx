import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";

import { Skeleton } from "@/components/ui/skeleton";
import { InvoiceDocument } from "@/features/billing/components/invoice-document";
import { loadAdminInvoice } from "@/features/billing/queries";
import { uuid } from "@/lib/zod-helpers";

export const metadata: Metadata = {
  title: "พิมพ์ใบแจ้งค่าบริการ · Pinnacle Express",
};

async function InvoicePrint({
  params,
}: {
  params: PageProps<"/admin/billing/invoices/[id]/print">["params"];
}) {
  await connection();
  const { id } = await params;
  if (!uuid.safeParse(id).success) notFound();
  const loaded = await loadAdminInvoice(id);
  if (!loaded) notFound();
  return (
    <InvoiceDocument
      invoice={loaded.invoice}
      lines={loaded.lines}
      backHref={`/admin/billing/invoices/${id}`}
    />
  );
}

export default function AdminInvoicePrintPage(
  props: PageProps<"/admin/billing/invoices/[id]/print">,
) {
  return (
    <Suspense fallback={<Skeleton className="m-4 h-96 w-full max-w-3xl" />}>
      <InvoicePrint params={props.params} />
    </Suspense>
  );
}
