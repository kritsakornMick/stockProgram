import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";

import { Skeleton } from "@/components/ui/skeleton";
import { InvoiceDocument } from "@/features/billing/components/invoice-document";
import { loadPortalInvoice } from "@/features/billing/queries";
import { uuid } from "@/lib/zod-helpers";

export const metadata: Metadata = {
  title: "พิมพ์ใบแจ้งค่าบริการ · Pinnacle Express",
};

async function PortalInvoicePrint({
  params,
}: {
  params: PageProps<"/portal/invoices/[id]/print">["params"];
}) {
  await connection();
  const { id } = await params;
  if (!uuid.safeParse(id).success) notFound();
  const loaded = await loadPortalInvoice(id);
  if (!loaded) notFound();
  return (
    <InvoiceDocument
      invoice={loaded.invoice}
      lines={loaded.lines}
      backHref={`/portal/invoices/${id}`}
    />
  );
}

export default function PortalInvoicePrintPage(
  props: PageProps<"/portal/invoices/[id]/print">,
) {
  return (
    <Suspense fallback={<Skeleton className="m-4 h-96 w-full max-w-3xl" />}>
      <PortalInvoicePrint params={props.params} />
    </Suspense>
  );
}
