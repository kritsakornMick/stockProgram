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
import { CloseIssuePanel } from "@/features/stock/components/close-issue-panel";
import { IssueScan } from "@/features/stock/components/issue-scan";
import { loadIssue, type IssueLine } from "@/features/stock/queries";
import { requireRole } from "@/lib/auth";
import { formatBbd, formatDate, formatDateTime } from "@/lib/dates";
import { bangkokDateString } from "@/lib/report-dates";
import { uuid } from "@/lib/zod-helpers";

export const metadata: Metadata = { title: "ใบเบิก · Pinnacle Express" };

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

const LINE_COLUMNS: Column<IssueLine>[] = [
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
    cell: (line) => `−${Math.abs(line.qtyEa).toLocaleString("th-TH")}`,
    align: "right",
  },
  {
    key: "reason",
    header: "เหตุผล (ไม่ตาม FEFO)",
    cell: (line) => line.reason ?? "-",
  },
];

async function IssueDetailView({
  params,
}: {
  params: PageProps<"/issues/[id]">["params"];
}) {
  const { id } = await params;
  if (!uuid.safeParse(id).success) notFound();

  const user = await requireRole(["admin", "staff"]);
  const loaded = await loadIssue(id);
  if (!loaded) notFound();
  const { issue, lines } = loaded;
  const open = issue.status === "open";

  return (
    <div className="flex flex-col gap-8">
      <dl className="grid gap-4 rounded-xl border border-border bg-card p-4 sm:grid-cols-2 md:p-5 lg:grid-cols-4">
        <Info label="สถานะ">
          <StatusBadge status={open ? "issue.open" : "issue.closed"} />
        </Info>
        <Info label="เจ้าของสินค้า">
          <span className="font-mono font-semibold">{issue.customerCode}</span>{" "}
          {issue.customerName}
        </Info>
        <Info label="คลัง">
          <span className="font-mono">{issue.warehouseCode}</span>
        </Info>
        <Info label="วันที่ส่ง">{formatDate(issue.deliveredDate)}</Info>
        <Info label="เลขที่เอกสารการส่ง (Delivery Doc)">
          <span className="font-mono">{issue.deliveryDocNo ?? "-"}</span>
        </Info>
        <Info label="กิจกรรม/แคมเปญ">{issue.activityRef ?? "-"}</Info>
        <Info label="ปลายทาง">{issue.shipTo ?? "-"}</Info>
        <Info label="หมายเหตุ">{issue.note ?? "-"}</Info>
      </dl>

      {open ? (
        <IssueScan
          issue={{
            id: issue.id,
            issueNo: issue.issueNo,
            customerId: issue.customerId,
            customerCode: issue.customerCode,
            warehouseId: issue.warehouseId,
            status: issue.status,
          }}
          today={bangkokDateString()}
          canOverrideExpired={user.role === "admin" && user.aal === "aal2"}
        />
      ) : null}

      <section className="flex flex-col gap-3">
        <h2 className="text-[22px] font-semibold">
          รายการที่เบิกแล้ว ({lines.length.toLocaleString("th-TH")})
        </h2>
        {lines.length === 0 ? (
          <p className="text-base text-muted-foreground">ยังไม่มีรายการเบิก</p>
        ) : (
          <DataTable
            caption="รายการที่เบิกออก"
            columns={LINE_COLUMNS}
            rows={lines}
            getRowKey={(line) => String(line.id)}
          />
        )}
      </section>

      {open ? (
        <CloseIssuePanel
          issueId={issue.id}
          initialDate={issue.deliveredDate}
          initialDoc={issue.deliveryDocNo}
          hasLines={lines.length > 0}
        />
      ) : null}
    </div>
  );
}

export default function IssueDetailPage(props: PageProps<"/issues/[id]">) {
  return (
    <>
      <PageHeader
        title="ใบเบิก/ส่งสินค้าออก"
        backHref="/issues"
        backLabel="เบิก/ส่งออก"
        actions={
          <Suspense fallback={null}>
            <PrintLink params={props.params} />
          </Suspense>
        }
      />
      <Suspense fallback={null}>
        <LiveForId params={props.params} kind="issue" />
      </Suspense>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <IssueDetailView params={props.params} />
      </Suspense>
    </>
  );
}

async function PrintLink({
  params,
}: {
  params: PageProps<"/issues/[id]">["params"];
}) {
  const { id } = await params;
  return (
    <LinkButton
      href={`/issues/${id}/print`}
      variant="secondary"
      prefetch={false}
    >
      <PrinterIcon aria-hidden="true" />
      พิมพ์ใบส่งสินค้า
    </LinkButton>
  );
}
