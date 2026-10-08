import { PrinterIcon } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { DataTable, type Column } from "@/components/data-table";
import { LinkButton } from "@/components/link-button";
import { LiveForId } from "@/components/live-for-id";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { CloseReceiptPanel } from "@/features/stock/components/close-receipt-panel";
import {
  ExpectedListEditor,
  type EditorLine,
} from "@/features/stock/components/expected-list-editor";
import { ReceivingScan } from "@/features/stock/components/receiving-scan";
import { ReconciliationPanel } from "@/features/stock/components/reconciliation-panel";
import {
  loadReceipt,
  loadReconciliation,
  type ReceiptLine,
} from "@/features/stock/queries";
import { createGuardedClient } from "@/lib/auth";
import { formatBbd, formatDate, formatDateTime } from "@/lib/dates";
import { uuid } from "@/lib/zod-helpers";

export const metadata: Metadata = { title: "ใบรับสินค้า · Pinnacle Express" };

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
      <dd className="text-base">{children}</dd>
    </div>
  );
}

const LINE_COLUMNS: Column<ReceiptLine>[] = [
  {
    key: "time",
    header: "เวลา",
    cell: (line) => formatDateTime(line.createdAt),
  },
  { key: "sku", header: "รหัสสินค้า", cell: (line) => line.sku, mono: true },
  { key: "name", header: "ชื่อสินค้า", cell: (line) => line.productName },
  { key: "lot", header: "ล็อต", cell: (line) => line.lotNo ?? "-", mono: true },
  { key: "bbd", header: "BBD", cell: (line) => formatBbd(line.expiryDate) },
  {
    key: "loc",
    header: "ตำแหน่ง",
    cell: (line) => line.locationCode,
    mono: true,
  },
  {
    key: "entered",
    header: "ที่กรอก",
    cell: (line) =>
      line.enteredUom && line.enteredQty
        ? `${line.enteredQty.toLocaleString("th-TH")} ${line.enteredUom}`
        : "-",
    align: "right",
  },
  {
    key: "qty",
    header: "จำนวน (EA)",
    cell: (line) => `+${line.qtyEa.toLocaleString("th-TH")}`,
    align: "right",
  },
];

async function ReceiptDetailView({
  params,
}: {
  params: PageProps<"/receiving/[id]">["params"];
}) {
  const { id } = await params;
  if (!uuid.safeParse(id).success) notFound();

  const loaded = await loadReceipt(id);
  if (!loaded) notFound();
  const { receipt, expected, lines } = loaded;

  const supabase = await createGuardedClient(["admin", "staff"]);
  const [location, reconciliation] = await Promise.all([
    supabase
      .from("locations")
      .select("id, code")
      .eq("warehouse_id", receipt.warehouseId)
      .eq("kind", "receiving")
      .eq("is_active", true)
      .maybeSingle(),
    loadReconciliation(id),
  ]);

  const open = receipt.status === "open";
  const started = lines.length > 0;
  const editorLines: EditorLine[] = expected.map((line) => ({
    sku: line.sku,
    qty: String(line.expectedQty),
    uom: "",
    lotNo: line.lotNo ?? "",
    expiryDate: line.expiryDate ?? "",
    // stored per EA
    unitCost: line.unitCost === null ? "" : String(line.unitCost),
    costUom: "",
  }));

  return (
    <div className="flex flex-col gap-8">
      <dl className="grid gap-4 rounded-xl border border-border bg-card p-4 sm:grid-cols-2 md:p-5 lg:grid-cols-4">
        <Info label="สถานะ">
          <StatusBadge status={open ? "receipt.open" : "receipt.closed"} />
        </Info>
        <Info label="เจ้าของสินค้า">
          <span className="font-mono font-semibold">
            {receipt.customerCode}
          </span>{" "}
          {receipt.customerName}
        </Info>
        <Info label="คลัง">
          <span className="font-mono">{receipt.warehouseCode}</span>
        </Info>
        <Info label="วันที่รับ">{formatDate(receipt.receivedDate)}</Info>
        <Info label="เลขที่ Invoice เจ้าของสินค้า">
          <span className="font-mono">{receipt.supplierInvoiceNo ?? "-"}</span>
        </Info>
        <Info label="กิจกรรม/แคมเปญ">{receipt.activityRef ?? "-"}</Info>
        <Info label="หมายเหตุ">{receipt.note ?? "-"}</Info>
        {receipt.discrepancyNote ? (
          <Info label="หมายเหตุความต่าง">{receipt.discrepancyNote}</Info>
        ) : null}
      </dl>

      {open ? (
        <ReceivingScan
          receipt={{
            id: receipt.id,
            receiptNo: receipt.receiptNo,
            customerId: receipt.customerId,
            customerCode: receipt.customerCode,
            warehouseId: receipt.warehouseId,
            status: receipt.status,
          }}
          defaultLocation={location.data ?? null}
          expected={expected.map((line) => ({
            productId: line.productId,
            sku: line.sku,
            lotNo: line.lotNo,
            expiryDate: line.expiryDate,
            expectedQty: line.expectedQty,
            unitCost: line.unitCost,
          }))}
        />
      ) : null}

      <section className="flex flex-col gap-3">
        <h2 className="text-[22px] font-semibold">
          รายการที่ต้องได้รับ (ตาม Invoice)
        </h2>
        {open && !started ? (
          <ExpectedListEditor
            receiptId={receipt.id}
            customerId={receipt.customerId}
            initial={editorLines}
          />
        ) : expected.length === 0 ? (
          <p className="text-base text-muted-foreground">
            ไม่มีรายการตาม Invoice
            {open ? " (เริ่มรับของแล้ว จึงเพิ่มรายการตาม Invoice ไม่ได้)" : ""}
          </p>
        ) : (
          <ul className="flex flex-col gap-1">
            {expected.map((line) => (
              <li
                key={`${line.productId}-${line.lotNo ?? ""}`}
                className="flex flex-wrap justify-between gap-2 rounded-md border border-border bg-card p-3 text-base"
              >
                <span>
                  <span className="font-mono font-semibold">{line.sku}</span>{" "}
                  {line.productName}
                  {line.lotNo ? ` · ล็อต ${line.lotNo}` : ""}
                  {line.expiryDate
                    ? ` · BBD ${formatBbd(line.expiryDate)}`
                    : ""}
                </span>
                <span className="tabular-nums">
                  {line.expectedQty.toLocaleString("th-TH")} EA
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-[22px] font-semibold">เทียบกับที่รับจริง</h2>
        <ReconciliationPanel
          rows={reconciliation}
          hasExpected={expected.length > 0}
        />
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-[22px] font-semibold">
          รายการที่รับแล้ว ({lines.length.toLocaleString("th-TH")})
        </h2>
        {lines.length === 0 ? (
          <p className="text-base text-muted-foreground">
            ยังไม่มีรายการรับเข้า
          </p>
        ) : (
          <DataTable
            caption="รายการที่รับเข้า"
            columns={LINE_COLUMNS}
            rows={lines}
            getRowKey={(line) => String(line.id)}
          />
        )}
      </section>

      {open ? (
        <CloseReceiptPanel
          receiptId={receipt.id}
          rows={reconciliation}
          hasExpected={expected.length > 0}
          hasLines={started}
        />
      ) : null}
    </div>
  );
}

export default function ReceiptDetailPage(props: PageProps<"/receiving/[id]">) {
  return (
    <>
      <PageHeader
        title="ใบรับสินค้า"
        backHref="/receiving"
        backLabel="รับสินค้า"
        actions={
          <Suspense fallback={null}>
            <PrintLink params={props.params} />
          </Suspense>
        }
      />
      <Suspense fallback={null}>
        <LiveForId params={props.params} kind="receipt" />
      </Suspense>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <ReceiptDetailView params={props.params} />
      </Suspense>
    </>
  );
}

async function PrintLink({
  params,
}: {
  params: PageProps<"/receiving/[id]">["params"];
}) {
  const { id } = await params;
  return (
    <LinkButton
      href={`/receiving/${id}/print`}
      variant="secondary"
      prefetch={false}
    >
      <PrinterIcon aria-hidden="true" />
      พิมพ์ใบรับสินค้า
    </LinkButton>
  );
}
