import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { DocumentSheet, SignatureBoxes } from "@/components/document-sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { loadReceipt, loadReconciliation } from "@/features/stock/queries";
import { formatBbd, formatDate, formatDateTime } from "@/lib/dates";
import { uuid } from "@/lib/zod-helpers";

export const metadata: Metadata = {
  title: "พิมพ์ใบรับสินค้า · Pinnacle Express",
};

const STATUS_TEXT = {
  ok: "ตรงกัน",
  short: "ขาด",
  over: "เกิน",
  unexpected: "ไม่อยู่ในรายการ Invoice",
  bbd_mismatch: "BBD ไม่ตรง",
} as const;

async function ReceiptPrint({
  params,
}: {
  params: PageProps<"/receiving/[id]/print">["params"];
}) {
  const { id } = await params;
  if (!uuid.safeParse(id).success) notFound();
  const loaded = await loadReceipt(id);
  if (!loaded) notFound();
  const { receipt, expected, lines } = loaded;
  const reconciliation = await loadReconciliation(id);
  const differences =
    expected.length > 0
      ? reconciliation.filter((row) => row.status !== "ok")
      : [];
  const ordered = [...lines].reverse();

  return (
    <DocumentSheet
      title="ใบรับสินค้า (Goods Received Note)"
      documentNo={receipt.receiptNo}
      backHref={`/receiving/${id}`}
      fields={[
        {
          label: "เจ้าของสินค้า",
          value: `${receipt.customerCode} ${receipt.customerName}`,
        },
        { label: "คลัง", value: receipt.warehouseCode },
        {
          label: "เลขที่ Invoice เจ้าของสินค้า",
          value: receipt.supplierInvoiceNo ?? "",
        },
        { label: "กิจกรรม/แคมเปญ", value: receipt.activityRef ?? "" },
        { label: "วันที่รับ", value: formatDate(receipt.receivedDate) },
        {
          label: "สถานะ",
          value:
            receipt.status === "open"
              ? "เปิดอยู่"
              : `ปิดแล้ว ${formatDateTime(receipt.closedAt)}`,
        },
      ]}
    >
      <table data-testid="print-lines">
        <thead>
          <tr>
            <th>#</th>
            <th>รหัสสินค้า (Material Code)</th>
            <th>ชื่อสินค้า</th>
            <th>ล็อต</th>
            <th>BBD</th>
            <th>จำนวน (EA)</th>
            <th>ที่กรอก</th>
            <th>ตำแหน่ง</th>
          </tr>
        </thead>
        <tbody>
          {ordered.map((line, index) => (
            <tr key={line.id}>
              <td>{index + 1}</td>
              <td className="font-mono">{line.sku}</td>
              <td>{line.productName}</td>
              <td className="font-mono">{line.lotNo ?? "-"}</td>
              <td>{formatBbd(line.expiryDate)}</td>
              <td className="text-right">
                {line.qtyEa.toLocaleString("th-TH")}
              </td>
              <td className="text-right">
                {line.enteredUom && line.enteredQty
                  ? `${line.enteredQty.toLocaleString("th-TH")} ${line.enteredUom}`
                  : "-"}
              </td>
              <td className="font-mono">{line.locationCode}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {expected.length > 0 ? (
        <section className="mt-4" data-testid="print-differences">
          <h2 className="mb-1 font-bold">
            {differences.length === 0
              ? "เทียบกับ Invoice: ตรงกันทุกรายการ"
              : `ความต่างจาก Invoice (${differences.length.toLocaleString("th-TH")} รายการ)`}
          </h2>
          {differences.length > 0 ? (
            <table>
              <thead>
                <tr>
                  <th>รหัสสินค้า</th>
                  <th>ล็อต</th>
                  <th>ตาม Invoice</th>
                  <th>รับจริง</th>
                  <th>ผลต่าง</th>
                  <th>สถานะ</th>
                </tr>
              </thead>
              <tbody>
                {differences.map((row) => (
                  <tr key={`${row.productId}-${row.lotNo ?? ""}-${row.status}`}>
                    <td className="font-mono">{row.sku}</td>
                    <td className="font-mono">{row.lotNo ?? "-"}</td>
                    <td className="text-right">
                      {row.expectedQty?.toLocaleString("th-TH") ?? "-"}
                    </td>
                    <td className="text-right">
                      {row.receivedQty.toLocaleString("th-TH")}
                    </td>
                    <td className="text-right">{row.difference ?? "-"}</td>
                    <td>{STATUS_TEXT[row.status]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
          {receipt.discrepancyNote ? (
            <p className="mt-2">
              <strong>หมายเหตุ:</strong> {receipt.discrepancyNote}
            </p>
          ) : null}
        </section>
      ) : null}

      <SignatureBoxes
        labels={["ผู้ส่งสินค้า", "ผู้รับสินค้า (คลัง)", "ผู้ตรวจสอบ"]}
      />
    </DocumentSheet>
  );
}

export default function ReceiptPrintPage(
  props: PageProps<"/receiving/[id]/print">,
) {
  return (
    <Suspense fallback={<Skeleton className="m-4 h-96 w-full max-w-3xl" />}>
      <ReceiptPrint params={props.params} />
    </Suspense>
  );
}
