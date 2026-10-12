import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";

import { DocumentSheet, SignatureBoxes } from "@/components/document-sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { scopeLabel } from "@/features/counts/labels";
import { loadCountHeader, loadCountReview } from "@/features/counts/queries";
import { formatBbd, formatDateTime } from "@/lib/dates";
import { uuid } from "@/lib/zod-helpers";

export const metadata: Metadata = {
  title: "พิมพ์ใบผลต่างการนับสต็อก · Pinnacle Express",
};

const STATUS_TEXT = {
  open: "กำลังนับ",
  submitted: "รออนุมัติ",
  approved: "อนุมัติแล้ว",
  cancelled: "ยกเลิก",
} as const;

function signed(value: number | null): string {
  if (value === null) return "-";
  if (value > 0) return `+${value.toLocaleString("th-TH")}`;
  if (value < 0) return `-${Math.abs(value).toLocaleString("th-TH")}`;
  return "0";
}

async function CountPrint({
  params,
}: {
  params: PageProps<"/counts/[id]/print">["params"];
}) {
  await connection();
  const { id } = await params;
  if (!uuid.safeParse(id).success) notFound();
  const header = await loadCountHeader(id);
  if (!header) notFound();
  const lines = (await loadCountReview(id)) ?? [];
  const different = lines.filter(
    (line) => line.delta !== 0 && line.delta !== null,
  );
  const over = lines.reduce(
    (sum, line) => sum + Math.max(line.delta ?? 0, 0),
    0,
  );
  const short = lines.reduce(
    (sum, line) => sum + Math.max(-(line.delta ?? 0), 0),
    0,
  );

  return (
    <DocumentSheet
      title="ใบผลต่างการนับสต็อก"
      documentNo={header.countNo}
      backHref={`/counts/${id}`}
      fields={[
        { label: "คลัง", value: header.warehouseCode },
        { label: "ขอบเขต", value: scopeLabel(header.scope) },
        { label: "สถานะ", value: STATUS_TEXT[header.status] },
        { label: "เริ่มนับ", value: formatDateTime(header.createdAt) },
        { label: "ผู้นับ", value: header.createdByName },
        {
          label: "อนุมัติ",
          value: header.approvedAt
            ? `${formatDateTime(header.approvedAt)} ${header.approvedByName ?? ""}`
            : "",
        },
      ]}
    >
      <table data-testid="print-lines">
        <thead>
          <tr>
            <th>#</th>
            <th>ตำแหน่ง</th>
            <th>รหัสสินค้า</th>
            <th>ชื่อสินค้า</th>
            <th>ล็อต / BBD</th>
            <th>นับได้</th>
            <th>ในระบบตอนนับ</th>
            <th>ผลต่าง</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line, index) => (
            <tr key={line.lineId}>
              <td>{index + 1}</td>
              <td className="font-mono">{line.locationCode}</td>
              <td className="font-mono">{line.sku}</td>
              <td>{line.productName}</td>
              <td>
                {line.lotNo
                  ? `${line.lotNo} · ${formatBbd(line.expiryDate)}`
                  : "-"}
              </td>
              <td className="text-right">
                {line.countedQty.toLocaleString("th-TH")}
              </td>
              <td className="text-right">
                {line.systemQty === null
                  ? "-"
                  : line.systemQty.toLocaleString("th-TH")}
              </td>
              <td className="text-right font-bold">{signed(line.delta)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-3" data-testid="print-summary">
        รวม {lines.length.toLocaleString("th-TH")} รายการ · ผลต่าง{" "}
        {different.length.toLocaleString("th-TH")} รายการ · นับได้เกิน +
        {over.toLocaleString("th-TH")} ชิ้น · นับได้ขาด −
        {short.toLocaleString("th-TH")} ชิ้น
      </p>
      <SignatureBoxes labels={["ผู้นับ", "ผู้ตรวจสอบ", "ผู้อนุมัติ"]} />
    </DocumentSheet>
  );
}

export default function CountPrintPage(props: PageProps<"/counts/[id]/print">) {
  return (
    <Suspense fallback={<Skeleton className="m-4 h-96 w-full max-w-3xl" />}>
      <CountPrint params={props.params} />
    </Suspense>
  );
}
