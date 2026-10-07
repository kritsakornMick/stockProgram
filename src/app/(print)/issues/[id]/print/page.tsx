import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { DocumentSheet, SignatureBoxes } from "@/components/document-sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { loadIssue } from "@/features/stock/queries";
import { formatBbd, formatDate } from "@/lib/dates";
import { uuid } from "@/lib/zod-helpers";

export const metadata: Metadata = {
  title: "พิมพ์ใบส่งสินค้า · Pinnacle Express",
};

async function IssuePrint({
  params,
}: {
  params: PageProps<"/issues/[id]/print">["params"];
}) {
  const { id } = await params;
  if (!uuid.safeParse(id).success) notFound();
  const loaded = await loadIssue(id);
  if (!loaded) notFound();
  const { issue, lines } = loaded;
  const ordered = [...lines].reverse();
  const total = ordered.reduce((sum, line) => sum + Math.abs(line.qtyEa), 0);

  return (
    <DocumentSheet
      title="ใบส่งสินค้า (Delivery Note)"
      documentNo={issue.issueNo}
      backHref={`/issues/${id}`}
      fields={[
        {
          label: "เจ้าของสินค้า",
          value: `${issue.customerCode} ${issue.customerName}`,
        },
        { label: "คลัง", value: issue.warehouseCode },
        { label: "เลขที่เอกสารการส่ง", value: issue.deliveryDocNo ?? "" },
        { label: "วันที่ส่ง", value: formatDate(issue.deliveredDate) },
        { label: "กิจกรรม/แคมเปญ", value: issue.activityRef ?? "" },
        { label: "ปลายทาง", value: issue.shipTo ?? "" },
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
            <th>ตำแหน่ง</th>
            <th>จำนวน (EA)</th>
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
              <td className="font-mono">{line.locationCode}</td>
              <td className="text-right">
                {Math.abs(line.qtyEa).toLocaleString("th-TH")}
              </td>
            </tr>
          ))}
          <tr>
            <td colSpan={6} className="text-right font-bold">
              รวม
            </td>
            <td className="text-right font-bold">
              {total.toLocaleString("th-TH")}
            </td>
          </tr>
        </tbody>
      </table>
      {issue.note ? (
        <p className="mt-3">
          <strong>หมายเหตุ:</strong> {issue.note}
        </p>
      ) : null}
      <SignatureBoxes
        labels={["ผู้จัดสินค้า", "ผู้ส่งสินค้า", "ผู้รับสินค้า"]}
      />
    </DocumentSheet>
  );
}

export default function IssuePrintPage(props: PageProps<"/issues/[id]/print">) {
  return (
    <Suspense fallback={<Skeleton className="m-4 h-96 w-full max-w-3xl" />}>
      <IssuePrint params={props.params} />
    </Suspense>
  );
}
