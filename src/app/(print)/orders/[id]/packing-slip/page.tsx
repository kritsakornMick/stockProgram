import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";

import { BrandMark } from "@/components/brand-mark";
import { DocumentSheet } from "@/components/document-sheet";
import { LinkButton } from "@/components/link-button";
import { PrintButton } from "@/components/print-button";
import { QrSvg } from "@/components/qr-svg";
import { Skeleton } from "@/components/ui/skeleton";
import { loadOrder } from "@/features/orders/queries";
import { formatDateTime } from "@/lib/dates";
import { oneOf } from "@/lib/search-params";
import { uuid } from "@/lib/zod-helpers";

export const metadata: Metadata = {
  title: "ใบแพ็กสินค้า · Pinnacle Express",
};

const LABEL_CSS = `
@page { size: 100mm 150mm; margin: 4mm; }
@media print {
  .no-print { display: none !important; }
  html, body { background: #fff !important; }
  .label-sheet { border: 0 !important; margin: 0 !important; width: auto !important; box-shadow: none !important; }
}
.label-sheet table { border-collapse: collapse; width: 100%; }
.label-sheet th, .label-sheet td { border: 1px solid #000; padding: 2px 4px; vertical-align: top; }
`;

// The packing slip of an order: the merchant, the order number and QR code (scanned at the packing
// station), the recipient, the items and quantities, the serials of each line. It shows no prices.
// A4 by default; ?size=label gives a 100 x 150 mm label.
async function PackingSlip({
  params,
  searchParams,
}: {
  params: PageProps<"/orders/[id]/packing-slip">["params"];
  searchParams: PageProps<"/orders/[id]/packing-slip">["searchParams"];
}) {
  await connection();
  const { id } = await params;
  if (!uuid.safeParse(id).success) notFound();
  const size = oneOf((await searchParams).size, ["a4", "label"] as const, "a4");
  const loaded = await loadOrder(id);
  if (!loaded) notFound();
  const { order, items, picks } = loaded;
  const serialsOf = (itemId: string) =>
    picks
      .filter((pick) => pick.orderItemId === itemId && !pick.reversed)
      .flatMap((pick) => pick.serials);
  const total = items.reduce((sum, item) => sum + item.qty, 0);

  const table = (
    <table data-testid="slip-lines">
      <thead>
        <tr>
          <th>#</th>
          <th>รหัสสินค้า</th>
          <th>ชื่อสินค้า</th>
          <th>จำนวน</th>
          <th>หยิบ ✓</th>
        </tr>
      </thead>
      <tbody>
        {items.map((item, index) => (
          <tr key={item.id}>
            <td>{index + 1}</td>
            <td className="font-mono">{item.sku}</td>
            <td>
              {item.productName}
              {serialsOf(item.id).length > 0 ? (
                <span className="block font-mono text-[9pt]">
                  Serial: {serialsOf(item.id).join(", ")}
                </span>
              ) : null}
            </td>
            <td className="text-right font-bold">
              {item.qty.toLocaleString("th-TH")}
            </td>
            <td className="w-10" />
          </tr>
        ))}
        <tr>
          <td colSpan={3} className="text-right font-bold">
            รวม
          </td>
          <td className="text-right font-bold">
            {total.toLocaleString("th-TH")}
          </td>
          <td />
        </tr>
      </tbody>
    </table>
  );

  if (size === "label") {
    return (
      <div className="min-h-dvh bg-muted print:bg-white">
        <style>{LABEL_CSS}</style>
        <div className="no-print sticky top-0 z-10 flex flex-wrap items-center gap-3 border-b border-border bg-card p-3">
          <LinkButton href={`/orders/${id}`} variant="secondary">
            กลับ
          </LinkButton>
          <LinkButton
            href={`/orders/${id}/packing-slip`}
            variant="secondary"
            prefetch={false}
          >
            พิมพ์แบบ A4
          </LinkButton>
          <PrintButton />
        </div>
        <article
          className="label-sheet mx-auto my-4 w-[100mm] border border-border bg-white p-[4mm] text-[9pt] leading-snug text-black"
          data-testid="packing-slip"
        >
          <header className="flex items-start justify-between gap-2 border-b-2 border-black pb-1">
            <div>
              <BrandMark variant="black" className="h-6" />
              <p className="font-bold">{order.customerName}</p>
            </div>
            <QrSvg
              value={order.qrCode}
              label="QR ของออเดอร์"
              className="size-[26mm]"
            />
          </header>
          <p
            className="font-mono text-[12pt] font-bold"
            data-testid="document-no"
          >
            {order.orderNo}
          </p>
          <p>
            <strong>ผู้รับ:</strong> {order.recipientName}
            {order.recipientPhone ? ` · ${order.recipientPhone}` : ""}
          </p>
          <p>
            {order.recipientAddress}
            {order.recipientPostcode ? ` ${order.recipientPostcode}` : ""}
          </p>
          <div className="my-1">{table}</div>
          {order.note ? (
            <p>
              <strong>หมายเหตุ:</strong> {order.note}
            </p>
          ) : null}
        </article>
      </div>
    );
  }

  return (
    <DocumentSheet
      title="ใบแพ็กสินค้า (Packing Slip)"
      documentNo={order.orderNo}
      backHref={`/orders/${id}`}
      fields={[
        { label: "ร้าน", value: order.customerName },
        { label: "สร้างเมื่อ", value: formatDateTime(order.createdAt) },
        { label: "ผู้รับ", value: order.recipientName },
        { label: "เบอร์โทร", value: order.recipientPhone ?? "" },
        {
          label: "ที่อยู่",
          value: `${order.recipientAddress}${order.recipientPostcode ? ` ${order.recipientPostcode}` : ""}`,
        },
        { label: "กำหนดส่ง", value: formatDateTime(order.slaDueAt) },
      ]}
    >
      <div className="flex items-start gap-4" data-testid="packing-slip">
        <div className="flex-1">{table}</div>
        <div className="flex flex-col items-center gap-1">
          <QrSvg
            value={order.qrCode}
            label="QR ของออเดอร์"
            className="size-[34mm]"
          />
          <p className="font-mono text-[9pt] font-bold">{order.qrCode}</p>
        </div>
      </div>
      {order.note ? (
        <p className="mt-3">
          <strong>หมายเหตุ:</strong> {order.note}
        </p>
      ) : null}
      <p className="mt-3 text-[9pt]">
        <a
          href={`/orders/${id}/packing-slip?size=label`}
          className="no-print underline"
        >
          พิมพ์แบบฉลาก 100×150 มม.
        </a>
      </p>
    </DocumentSheet>
  );
}

export default function PackingSlipPage(
  props: PageProps<"/orders/[id]/packing-slip">,
) {
  return (
    <Suspense fallback={<Skeleton className="m-4 h-96 w-full max-w-3xl" />}>
      <PackingSlip params={props.params} searchParams={props.searchParams} />
    </Suspense>
  );
}
