import { ClipboardCheckIcon, PrinterIcon } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";

import { DataTable, type Column } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { ExportButton } from "@/components/export-button";
import { HubTabs, STOCK_HUB_TABS } from "@/components/hub-tabs";
import { LinkButton } from "@/components/link-button";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { CountActions } from "@/features/counts/components/count-actions";
import { scopeLabel } from "@/features/counts/labels";
import {
  loadCountHeader,
  loadCountProgress,
  loadCountReview,
  loadCountVariance,
} from "@/features/counts/queries";
import type { CountReviewLine } from "@/features/counts/types";
import { requireRole } from "@/lib/auth";
import { formatBbd, formatDateTime } from "@/lib/dates";
import { formatSignedQuantity, type StatusKey } from "@/lib/status";
import { uuid } from "@/lib/zod-helpers";

export const metadata: Metadata = {
  title: "ใบนับสต็อก · Pinnacle Express",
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

function deltaStatus(delta: number): StatusKey {
  if (delta < 0) return "recon.short";
  if (delta > 0) return "recon.over";
  return "recon.ok";
}

function reviewColumns(options: {
  showSystem: boolean;
  showCurrent: boolean;
  approved: boolean;
}): Column<CountReviewLine>[] {
  const columns: Column<CountReviewLine>[] = [
    {
      key: "loc",
      header: "ตำแหน่ง",
      cell: (line) => line.locationCode,
      mono: true,
    },
    {
      key: "sku",
      header: "สินค้า",
      cell: (line) => (
        <span className="flex flex-col items-end md:items-start">
          <span className="font-mono font-semibold">{line.sku}</span>
          <span className="text-[13px] text-muted-foreground md:text-left">
            {line.productName}
          </span>
        </span>
      ),
    },
    {
      key: "lot",
      header: "ล็อต / BBD",
      cell: (line) =>
        line.lotNo ? `${line.lotNo} · ${formatBbd(line.expiryDate)}` : "-",
    },
    {
      key: "counted",
      header: "นับได้",
      cell: (line) => (
        <span data-testid={`counted-${line.sku}`}>
          {line.countedQty.toLocaleString("th-TH")}
          {line.versions > 1 ? (
            <span className="ml-1 text-[13px] text-muted-foreground">
              (นับใหม่ {(line.versions - 1).toLocaleString("th-TH")} ครั้ง)
            </span>
          ) : null}
          {line.zeroConfirmed ? (
            <span className="ml-1 text-[13px] text-muted-foreground">
              (ยืนยันว่าไม่มี)
            </span>
          ) : null}
        </span>
      ),
      align: "right",
    },
  ];
  if (options.showSystem) {
    columns.push(
      {
        key: "system",
        header: "ในระบบตอนนับ",
        cell: (line) => (
          <span data-testid={`system-${line.sku}`}>
            {line.systemQty === null
              ? "-"
              : line.systemQty.toLocaleString("th-TH")}
          </span>
        ),
        align: "right",
      },
      {
        key: "delta",
        header: "ผลต่าง",
        cell: (line) => {
          if (line.delta === null) return "-";
          const signed = formatSignedQuantity(line.delta);
          return (
            <span
              className="flex flex-wrap items-center justify-end gap-2"
              data-testid={`delta-${line.sku}`}
            >
              <StatusBadge status={deltaStatus(line.delta)} />
              <span className={`font-bold tabular-nums ${signed.className}`}>
                {signed.text}
              </span>
            </span>
          );
        },
        align: "right",
      },
    );
  }
  if (options.showCurrent) {
    columns.push(
      {
        key: "current",
        header: "สต็อกตอนนี้",
        cell: (line) =>
          line.currentOnHand === null
            ? "-"
            : line.currentOnHand.toLocaleString("th-TH"),
        align: "right",
      },
      {
        key: "after",
        header: "หลังอนุมัติ",
        cell: (line) =>
          line.afterApproval === null ? (
            "-"
          ) : line.afterApproval < 0 ? (
            <span className="font-bold text-danger">
              ติดลบ ({line.afterApproval.toLocaleString("th-TH")}) อนุมัติไม่ได้
            </span>
          ) : (
            line.afterApproval.toLocaleString("th-TH")
          ),
        align: "right",
      },
    );
  }
  if (options.approved) {
    columns.push({
      key: "applied",
      header: "ปรับสต็อกแล้ว",
      cell: (line) => {
        if (line.appliedDelta === null) return "-";
        const signed = formatSignedQuantity(line.appliedDelta);
        return (
          <span className={`font-bold tabular-nums ${signed.className}`}>
            {signed.text}
          </span>
        );
      },
      align: "right",
    });
  }
  return columns;
}

async function CountView({
  params,
}: {
  params: PageProps<"/counts/[id]">["params"];
}) {
  await connection();
  const { id } = await params;
  if (!uuid.safeParse(id).success) notFound();
  const user = await requireRole(["admin", "staff"]);
  const isAdmin = user.role === "admin";
  const header = await loadCountHeader(id);
  if (!header) notFound();

  const [progress, review, variance] = await Promise.all([
    header.status === "open" || header.status === "submitted"
      ? loadCountProgress(id)
      : Promise.resolve(null),
    loadCountReview(id),
    isAdmin && (header.status === "submitted" || header.status === "approved")
      ? loadCountVariance(id)
      : Promise.resolve(null),
  ]);
  const lines = review ?? [];
  // Staff never see the system quantity of a blind count that is still open (the database nulls
  // it); an admin does.
  const hidden = header.blind && header.status === "open" && !isAdmin;
  const columns = reviewColumns({
    showSystem: !hidden,
    showCurrent: isAdmin && header.status === "submitted",
    approved: header.status === "approved",
  });

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <StatusBadge status={`count.${header.status}`} />
          <div className="flex flex-wrap gap-2">
            {header.status === "submitted" || header.status === "approved" ? (
              <LinkButton
                href={`/counts/${id}/print`}
                variant="secondary"
                data-testid="count-print"
              >
                <PrinterIcon aria-hidden="true" />
                พิมพ์ใบผลต่าง
              </LinkButton>
            ) : null}
            {isAdmin &&
            (header.status === "submitted" || header.status === "approved") ? (
              <ExportButton href={`/api/reports/count-variance?count=${id}`} />
            ) : null}
          </div>
        </div>
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Info label="คลัง">
            <span className="font-mono">{header.warehouseCode}</span>
          </Info>
          <Info label="ขอบเขต">{scopeLabel(header.scope)}</Info>
          <Info label="วิธีนับ">
            {header.blind ? "ปิดยอด (ไม่แสดงยอดในระบบ)" : "เห็นยอดในระบบ"}
          </Info>
          <Info label="เริ่มนับ">
            {formatDateTime(header.createdAt)} · {header.createdByName}
          </Info>
          {header.submittedAt ? (
            <Info label="ส่งตรวจนับ">
              {formatDateTime(header.submittedAt)} ·{" "}
              {header.submittedByName ?? ""}
            </Info>
          ) : null}
          {header.approvedAt ? (
            <Info label="อนุมัติ">
              {formatDateTime(header.approvedAt)} ·{" "}
              {header.approvedByName ?? ""}
            </Info>
          ) : null}
          {header.cancelledAt ? (
            <Info label="ยกเลิกเมื่อ">
              {formatDateTime(header.cancelledAt)} · {header.cancelReason ?? ""}
            </Info>
          ) : null}
          {header.note ? <Info label="หมายเหตุ">{header.note}</Info> : null}
        </dl>
      </section>

      {progress ? (
        <section
          className="grid gap-3 rounded-xl border border-border bg-card p-4 sm:grid-cols-3"
          data-testid="count-progress-card"
        >
          <Info label="นับแล้ว (รายการ)">
            <span
              className="text-2xl font-bold tabular-nums"
              data-testid="progress-counted"
            >
              {progress.linesCounted.toLocaleString("th-TH")}
            </span>
          </Info>
          <Info label="ยังไม่ได้นับ (รายการ)">
            <span
              className="text-2xl font-bold tabular-nums"
              data-testid="progress-uncounted"
            >
              {progress.linesUncounted.toLocaleString("th-TH")}
            </span>
          </Info>
          <Info label="ตำแหน่งที่นับครบ">
            <span className="text-2xl font-bold tabular-nums">
              {progress.locationsDone.toLocaleString("th-TH")} /{" "}
              {progress.locationsTotal.toLocaleString("th-TH")}
            </span>
          </Info>
        </section>
      ) : null}

      {variance ? (
        <section
          className="grid gap-3 rounded-xl border border-border bg-card p-4 sm:grid-cols-2 lg:grid-cols-4"
          data-testid="variance-summary"
        >
          <Info label="ความแม่นยำของสต็อก">
            <span
              className="text-2xl font-bold text-bronze tabular-nums"
              data-testid="variance-accuracy"
            >
              {variance.accuracyPct === null
                ? "-"
                : `${variance.accuracyPct.toLocaleString("th-TH")}%`}
            </span>
            <span className="block text-[13px] text-muted-foreground">
              ตรงกัน {variance.zeroVarianceLines.toLocaleString("th-TH")} จาก{" "}
              {variance.lines.toLocaleString("th-TH")} รายการ
            </span>
          </Info>
          <Info label="นับได้เกินระบบ (ชิ้น)">
            <span className="text-2xl font-bold tabular-nums">
              +{variance.unitsOver.toLocaleString("th-TH")}
            </span>
          </Info>
          <Info label="นับได้ขาดระบบ (ชิ้น)">
            <span className="text-2xl font-bold tabular-nums">
              −{variance.unitsShort.toLocaleString("th-TH")}
            </span>
          </Info>
        </section>
      ) : null}

      <CountActions
        countId={id}
        status={header.status}
        isAdmin={isAdmin}
        summary={variance}
      />

      {hidden ? (
        <p
          className="rounded-md bg-muted p-3 text-base"
          data-testid="blind-note"
        >
          นับแบบปิดยอด: ยอดในระบบถูกซ่อนไว้จนกว่าจะส่งตรวจนับ
        </p>
      ) : null}

      <section className="flex flex-col gap-3">
        <h2 className="text-xl font-semibold">รายการที่นับ</h2>
        {review === null ? (
          <EmptyState
            icon={ClipboardCheckIcon}
            title="โหลดรายการที่นับไม่สำเร็จ กรุณาลองใหม่อีกครั้ง"
          />
        ) : lines.length === 0 ? (
          <EmptyState
            icon={ClipboardCheckIcon}
            title="ยังไม่มีรายการที่นับ"
            action={
              header.status === "open" ? (
                <LinkButton href={`/counts/${id}/scan`}>ไปหน้านับ</LinkButton>
              ) : undefined
            }
          />
        ) : (
          <DataTable
            caption="รายการที่นับ"
            columns={columns}
            rows={lines}
            getRowKey={(line) => line.lineId}
          />
        )}
      </section>
    </div>
  );
}

export default function CountPage(props: PageProps<"/counts/[id]">) {
  return (
    <>
      <PageHeader
        title="ใบนับสต็อก"
        backHref="/counts"
        backLabel="นับสต็อก"
        className="mb-2"
      />
      <HubTabs tabs={STOCK_HUB_TABS} active="counts" label="หมวดสต็อก" />
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <CountView params={props.params} />
      </Suspense>
    </>
  );
}
