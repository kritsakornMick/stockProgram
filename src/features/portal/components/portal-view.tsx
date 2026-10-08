"use client";

import { FileSpreadsheetIcon, PackageIcon, SearchIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { EmptyState } from "@/components/empty-state";
import { ExportButton } from "@/components/export-button";
import { LiveKpiCard } from "@/components/live-kpi-card";
import { LiveStatus } from "@/components/live-status";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { loadPortalAction } from "@/features/portal/actions";
import {
  PORTAL_SHOWN_ROWS,
  type PortalData,
  type PortalParams,
  type PortalTab,
} from "@/features/portal/types";
import { PresetLinks } from "@/features/stock/components/preset-links";
import { formatBbd, formatDateCe, formatNumber } from "@/lib/dates";
import { formatAmount, formatThbCompact, formatUnitCost } from "@/lib/money";
import { useLiveQuery } from "@/lib/realtime/use-live-query";
import { expiryState } from "@/lib/uom";
import { cn } from "@/lib/utils";

const TABS: { id: PortalTab; label: string }[] = [
  { id: "stock", label: "สต็อกของฉัน" },
  { id: "documents", label: "เอกสารรับ/ส่ง" },
  { id: "movement", label: "Stock Movement Report" },
  { id: "value", label: "มูลค่าเบิกออกตามกิจกรรม" },
  { id: "sales", label: "ยอดขาย" },
];

const TYPE_LABELS: Record<string, string> = {
  receive: "รับเข้า",
  issue: "ส่งออก",
  adjust: "ปรับยอด",
  import: "ตั้งต้น",
};

function tabHref(tab: PortalTab, params: PortalParams): string {
  const query = new URLSearchParams({ tab });
  if (tab === "stock") {
    if (params.q) query.set("q", params.q);
  } else {
    query.set("from", params.from);
    query.set("to", params.to);
    if (tab === "documents" && params.kind !== "all")
      query.set("kind", params.kind);
    if (tab === "movement" && params.activity)
      query.set("activity", params.activity);
  }
  return `/portal?${query}`;
}

// Column headers are English with Thai underneath: the brand owner reads English report fields.
function Th({ en, th, right }: { en: string; th: string; right?: boolean }) {
  return (
    <th
      scope="col"
      className={cn("px-3 py-2.5 align-bottom", right && "text-right")}
    >
      <span className="block text-[13px] font-semibold">{en}</span>
      <span className="block text-[12px] font-normal text-muted-foreground">
        {th}
      </span>
    </th>
  );
}

function TableCard({
  children,
  minWidth,
  testId,
}: {
  children: ReactNode;
  minWidth: string;
  testId: string;
}) {
  return (
    <div className="overflow-x-auto rounded-xl border border-border bg-card">
      <table
        className={cn("w-full text-left text-[14px]", minWidth)}
        data-testid={testId}
      >
        {children}
      </table>
    </div>
  );
}

function ShownNote({
  count,
  truncated,
}: {
  count: number;
  truncated: boolean;
}) {
  return (
    <p className="text-base text-muted-foreground">
      {truncated
        ? `แสดง ${formatNumber(PORTAL_SHOWN_ROWS)} แถวแรก ส่งออก Excel เพื่อดูทั้งหมด`
        : `${formatNumber(count)} แถว`}
    </p>
  );
}

// The brand-owner dashboard (docs/phase-3 B4): read only, no edit control anywhere. The page is
// refreshed through realtime on stock_levels; row-level security already limits which events this
// customer receives. Locations and staff names are never shown.
export function PortalView({
  initialData,
  nowIso,
}: {
  initialData: PortalData;
  nowIso: string;
}) {
  const params = initialData.params;
  const live = useLiveQuery<PortalData>({
    key: `portal:${params.tab}`,
    fetcher: async () => {
      const result = await loadPortalAction(params);
      // Access was withdrawn (for example the customer was deactivated): end the session.
      if (!result.ok && result.error.code === "FORBIDDEN") {
        window.location.replace("/auth/denied");
      }
      return result;
    },
    initialData,
    subscriptions: [{ table: "stock_levels" }],
    pollMs: 60_000,
  });
  const data = live.data;
  const k = data.kpis;
  const now = new Date(nowIso);

  const exportQuery = new URLSearchParams();
  if (params.tab === "stock" && params.q) exportQuery.set("q", params.q);
  if (params.tab === "movement") {
    exportQuery.set("from", params.from);
    exportQuery.set("to", params.to);
    if (params.activity) exportQuery.set("activity", params.activity);
  }

  return (
    <div className="flex flex-col gap-5" data-testid="portal">
      <LiveStatus
        status={live.status}
        lastUpdatedAt={live.lastUpdatedAt}
        failed={live.failed}
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 md:gap-4">
        <LiveKpiCard
          testId="portal-kpi-total"
          label="สินค้าคงเหลือทั้งหมด"
          value={formatNumber(k.totalEaOnHand)}
          hint="ชิ้น (หน่วย EA) ไม่รวมของชำรุด"
        />
        <LiveKpiCard
          testId="portal-kpi-value"
          label="มูลค่าสต็อก"
          value={formatThbCompact(k.stockValueThb)}
          hint={
            k.lotsWithoutCost > 0
              ? `ยังไม่รวม ${formatNumber(k.lotsWithoutCost)} ล็อตที่ไม่มีต้นทุน`
              : "ตามต้นทุนเฉลี่ย ไม่รวมของชำรุด"
          }
        />
        <LiveKpiCard
          testId="portal-kpi-sales"
          label="ยอดขายเดือนนี้"
          value={formatThbCompact(k.salesMonthThb)}
          hint={`กำไรขั้นต้น ${formatThbCompact(k.grossProfitMonthThb)}`}
        />
        <LiveKpiCard
          testId="portal-kpi-skus"
          label="รหัสสินค้าที่มีสต็อก"
          value={formatNumber(k.skusWithStock)}
          hint="รายการ"
        />
        <LiveKpiCard
          testId="portal-kpi-near"
          label="ใกล้หมดอายุ"
          value={formatNumber(k.lotsNearBbd)}
          hint="ล็อตที่ BBD ภายใน 30 วัน"
        />
        <LiveKpiCard
          testId="portal-kpi-expired"
          label="หมดอายุแล้ว"
          value={formatNumber(k.expiredLots)}
          hint="ล็อตที่ยังมียอดคงเหลือ"
          danger={k.expiredLots > 0}
        />
        <LiveKpiCard
          testId="portal-kpi-received"
          label="รับเข้าสัปดาห์นี้"
          value={formatNumber(k.receivedWeekEa)}
          hint="ชิ้น (หน่วย EA)"
        />
        <LiveKpiCard
          testId="portal-kpi-issued"
          label="ส่งออกสัปดาห์นี้"
          value={formatNumber(k.issuedWeekEa)}
          hint="ชิ้น (หน่วย EA)"
        />
        <LiveKpiCard
          testId="portal-kpi-open"
          label="เอกสารที่ยังเปิดอยู่"
          value={formatNumber(k.openDocuments)}
          hint="ใบรับและใบส่งที่ยังไม่ปิด"
        />
      </div>

      <nav aria-label="หมวดข้อมูล" className="flex flex-wrap gap-2">
        {TABS.map((tab) => (
          <Link
            key={tab.id}
            href={tabHref(tab.id, params)}
            prefetch={false}
            aria-current={tab.id === params.tab ? "page" : undefined}
            data-testid={`portal-tab-${tab.id}`}
            className={cn(
              "inline-flex min-h-11 items-center rounded-md border px-4 text-base font-semibold",
              tab.id === params.tab
                ? "border-foreground bg-primary text-primary-foreground"
                : "border-border bg-card hover:bg-muted",
            )}
          >
            {tab.label}
          </Link>
        ))}
      </nav>

      {params.tab === "stock" ? (
        <section className="flex flex-col gap-3" data-testid="portal-stock">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <form
              method="get"
              action="/portal"
              className="flex flex-wrap items-end gap-2"
            >
              <input type="hidden" name="tab" value="stock" />
              <label className="flex flex-col gap-1.5 text-base font-semibold">
                ค้นหา
                <Input
                  name="q"
                  defaultValue={params.q}
                  placeholder="รหัสหรือชื่อสินค้า"
                  autoComplete="off"
                  className="w-64"
                />
              </label>
              <Button type="submit" variant="secondary">
                <SearchIcon aria-hidden="true" />
                ค้นหา
              </Button>
            </form>
            <ExportButton href={`/api/portal/stock?${exportQuery}`} />
          </div>
          {data.stock.length === 0 ? (
            <EmptyState
              icon={PackageIcon}
              title={params.q ? "ไม่พบสินค้าที่ค้นหา" : "ยังไม่มีสินค้าคงเหลือ"}
            />
          ) : (
            <>
              <ShownNote count={data.stock.length} truncated={data.truncated} />
              <TableCard minWidth="min-w-[52rem]" testId="portal-stock-table">
                <caption className="sr-only">Stock Amount Report</caption>
                <thead>
                  <tr className="bg-muted">
                    <Th en="Material Code" th="รหัสสินค้า" />
                    <Th en="Material Description" th="ชื่อสินค้า" />
                    <Th en="Lot No." th="เลขล็อต" />
                    <Th en="BBD" th="วันหมดอายุ" />
                    <Th en="Qty in EA" th="จำนวน (EA)" right />
                    <Th en="Qty in packs" th="จำนวนเป็นลัง" right />
                    <Th en="Damaged (EA)" th="ชำรุด (EA)" right />
                    <Th en="Unit cost (THB/EA)" th="ต้นทุน/EA (บาท)" right />
                    <Th en="Value (THB)" th="มูลค่า (บาท)" right />
                  </tr>
                </thead>
                <tbody>
                  {data.stock.map((row, index) => {
                    const state = expiryState(row.daysLeft);
                    return (
                      <tr
                        key={`${row.materialCode}-${row.lotNo}-${index}`}
                        data-expiry={state}
                        className={cn(
                          "border-t border-border",
                          state === "expired" && "bg-danger-soft",
                          state === "soon" && "bg-warning-soft",
                        )}
                      >
                        <td className="px-3 py-2 font-mono font-semibold">
                          {row.materialCode}
                        </td>
                        <td className="px-3 py-2">{row.description}</td>
                        <td className="px-3 py-2 font-mono">
                          {row.lotNo ?? "-"}
                        </td>
                        <td className="px-3 py-2">
                          {formatBbd(row.bbd)}
                          {state === "expired" ? (
                            <>
                              {" "}
                              <StatusBadge status="expiry.expired" />
                            </>
                          ) : null}
                          {state === "soon" ? (
                            <>
                              {" "}
                              <StatusBadge status="expiry.soon" />
                            </>
                          ) : null}
                          {row.daysLeft !== null ? (
                            <span className="block text-[13px] text-muted-foreground tabular-nums">
                              {row.daysLeft < 0
                                ? `หมดอายุมา ${formatNumber(-row.daysLeft)} วัน`
                                : `อีก ${formatNumber(row.daysLeft)} วัน`}
                            </span>
                          ) : null}
                        </td>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums">
                          {formatNumber(row.qtyEa)}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {row.packDisplay}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {row.qtyDamagedEa > 0
                            ? formatNumber(row.qtyDamagedEa)
                            : "-"}
                        </td>
                        {row.valueThb === null ? (
                          <td
                            colSpan={2}
                            className="px-3 py-2 text-right"
                            data-testid="portal-no-cost"
                          >
                            <StatusBadge status="cost.missing" />
                          </td>
                        ) : (
                          <>
                            <td className="px-3 py-2 text-right tabular-nums">
                              {formatUnitCost(row.unitCost)}
                            </td>
                            <td
                              className="px-3 py-2 text-right tabular-nums"
                              data-testid="portal-row-value"
                            >
                              {formatAmount(row.valueThb)}
                            </td>
                          </>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </TableCard>
            </>
          )}
        </section>
      ) : null}

      {params.tab !== "stock" ? (
        <section className="flex flex-col gap-3">
          <PresetLinks
            basePath="/portal"
            params={{ tab: params.tab }}
            from={params.from}
            to={params.to}
            now={now}
          />
          <form
            method="get"
            action="/portal"
            className="flex flex-wrap items-end gap-3"
          >
            <input type="hidden" name="tab" value={params.tab} />
            <label className="flex flex-col gap-1.5 text-base font-semibold">
              ตั้งแต่วันที่
              <Input
                type="date"
                name="from"
                defaultValue={params.from}
                required
              />
            </label>
            <label className="flex flex-col gap-1.5 text-base font-semibold">
              ถึงวันที่
              <Input type="date" name="to" defaultValue={params.to} required />
            </label>
            {params.tab === "movement" ? (
              <label className="flex flex-col gap-1.5 text-base font-semibold">
                กิจกรรม
                <Input
                  name="activity"
                  defaultValue={params.activity}
                  placeholder="ชื่อกิจกรรม/แคมเปญ"
                  autoComplete="off"
                  className="w-56"
                />
              </label>
            ) : null}
            <Button type="submit" variant="secondary">
              <SearchIcon aria-hidden="true" />
              แสดง
            </Button>
            {params.tab === "movement" ? (
              <ExportButton href={`/api/portal/movements?${exportQuery}`} />
            ) : null}
          </form>
        </section>
      ) : null}

      {params.tab === "documents" ? (
        <section className="flex flex-col gap-3" data-testid="portal-documents">
          {data.documents.length === 0 ? (
            <EmptyState
              icon={FileSpreadsheetIcon}
              title="ไม่มีเอกสารในช่วงวันที่ที่เลือก"
            />
          ) : (
            <>
              <ShownNote
                count={data.documents.length}
                truncated={data.truncated}
              />
              <TableCard
                minWidth="min-w-[52rem]"
                testId="portal-documents-table"
              >
                <caption className="sr-only">เอกสารรับและส่งสินค้า</caption>
                <thead>
                  <tr className="bg-muted">
                    <Th en="Document No." th="เลขที่เอกสาร" />
                    <Th en="Type" th="ประเภท" />
                    <Th
                      en="Invoice / Delivery document"
                      th="เลขที่ Invoice / เอกสารการส่ง"
                    />
                    <Th en="Activity" th="กิจกรรม" />
                    <Th en="Date" th="วันที่" />
                    <Th en="Status" th="สถานะ" />
                    <Th en="Qty in EA" th="จำนวน (EA)" right />
                  </tr>
                </thead>
                <tbody>
                  {data.documents.map((doc) => (
                    <tr
                      key={doc.docNo}
                      className="border-t border-border"
                      data-doc-type={doc.docType}
                    >
                      <td className="px-3 py-2 font-mono font-semibold">
                        {doc.docNo}
                      </td>
                      <td className="px-3 py-2">
                        {doc.docType === "receive" ? "รับเข้า" : "ส่งออก"}
                      </td>
                      <td className="px-3 py-2 font-mono">
                        {doc.referenceNo ?? "-"}
                      </td>
                      <td className="px-3 py-2">{doc.activity ?? "-"}</td>
                      <td className="px-3 py-2">{formatDateCe(doc.docDate)}</td>
                      <td className="px-3 py-2">
                        <StatusBadge
                          status={
                            doc.docType === "receive"
                              ? doc.status === "open"
                                ? "receipt.open"
                                : "receipt.closed"
                              : doc.status === "open"
                                ? "issue.open"
                                : "issue.closed"
                          }
                        />
                      </td>
                      <td
                        className={cn(
                          "px-3 py-2 text-right font-semibold tabular-nums",
                          doc.docType === "issue"
                            ? "text-danger-soft-foreground"
                            : "text-success-soft-foreground",
                        )}
                      >
                        {doc.docType === "issue" ? "−" : "+"}
                        {formatNumber(Math.abs(doc.totalEa))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </TableCard>
            </>
          )}
        </section>
      ) : null}

      {params.tab === "movement" ? (
        <section className="flex flex-col gap-3" data-testid="portal-movement">
          {data.movements.length === 0 ? (
            <EmptyState
              icon={FileSpreadsheetIcon}
              title="ไม่มีรายการในช่วงวันที่ที่เลือก"
            />
          ) : (
            <>
              <ShownNote
                count={data.movements.length}
                truncated={data.truncated}
              />
              <TableCard
                minWidth="min-w-[72rem]"
                testId="portal-movement-table"
              >
                <caption className="sr-only">Stock Movement Report</caption>
                <thead>
                  <tr className="bg-muted">
                    <Th en="Material Code" th="รหัสสินค้า" />
                    <Th en="Material Description" th="ชื่อสินค้า" />
                    <Th en="BBD" th="วันหมดอายุ" />
                    <Th en="Qty in EA" th="จำนวน (EA)" right />
                    <Th en="Activity" th="กิจกรรม" />
                    <Th en="Date of receive" th="วันที่รับ" />
                    <Th
                      en="Invoice number from the brand owner"
                      th="เลขที่ Invoice เจ้าของสินค้า"
                    />
                    <Th en="Date of delivery" th="วันที่ส่ง" />
                    <Th en="Delivery document" th="เอกสารการส่ง" />
                    <Th en="Document No." th="เลขที่เอกสาร" />
                    <Th en="Type" th="ประเภท" />
                    <Th en="Unit cost (THB/EA)" th="ต้นทุน/EA (บาท)" right />
                    <Th en="Value (THB)" th="มูลค่า (บาท)" right />
                  </tr>
                </thead>
                <tbody>
                  {data.movements.map((row, index) => (
                    <tr
                      key={index}
                      className="border-t border-border"
                      data-doc-type={row.docType}
                    >
                      <td className="px-3 py-2 font-mono font-semibold">
                        {row.materialCode}
                      </td>
                      <td className="px-3 py-2">{row.description}</td>
                      <td className="px-3 py-2">{formatBbd(row.bbd)}</td>
                      <td
                        className={cn(
                          "px-3 py-2 text-right font-semibold tabular-nums",
                          row.qtyEa < 0
                            ? "text-danger-soft-foreground"
                            : "text-success-soft-foreground",
                        )}
                      >
                        {row.qtyEa > 0 ? "+" : "−"}
                        {formatNumber(Math.abs(row.qtyEa))}
                      </td>
                      <td className="px-3 py-2">{row.activity ?? "-"}</td>
                      <td className="px-3 py-2">
                        {formatDateCe(row.receivedDate)}
                      </td>
                      <td className="px-3 py-2 font-mono">
                        {row.invoiceNo ?? "-"}
                      </td>
                      <td className="px-3 py-2">
                        {formatDateCe(row.deliveredDate)}
                      </td>
                      <td className="px-3 py-2 font-mono">
                        {row.deliveryDocNo ?? "-"}
                      </td>
                      <td className="px-3 py-2 font-mono">
                        {row.docNo ?? "-"}
                      </td>
                      <td className="px-3 py-2">
                        {TYPE_LABELS[row.docType] ?? row.docType}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {row.unitCost === null
                          ? "-"
                          : formatUnitCost(row.unitCost)}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {row.valueThb === null
                          ? "-"
                          : formatAmount(row.valueThb)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </TableCard>
            </>
          )}
        </section>
      ) : null}

      {params.tab === "sales" ? (
        <section className="flex flex-col gap-3" data-testid="portal-sales">
          {data.sales.filter((row) => row.kind === "row").length === 0 ? (
            <EmptyState
              icon={FileSpreadsheetIcon}
              title="ไม่มียอดขายในช่วงวันที่ที่เลือก"
            />
          ) : (
            <TableCard minWidth="min-w-[48rem]" testId="portal-sales-table">
              <caption className="sr-only">ยอดขายตามสินค้า</caption>
              <thead>
                <tr className="bg-muted">
                  <Th en="Material Code" th="รหัสสินค้า" />
                  <Th en="Material Description" th="ชื่อสินค้า" />
                  <Th en="Sold (EA)" th="ขาย (EA)" right />
                  <Th en="Revenue (THB)" th="รายได้ (บาท)" right />
                  <Th en="Cost (THB)" th="ต้นทุน (บาท)" right />
                  <Th en="Gross profit (THB)" th="กำไรขั้นต้น (บาท)" right />
                  <Th en="Margin %" th="กำไร %" right />
                </tr>
              </thead>
              <tbody>
                {data.sales.map((row, index) => (
                  <tr
                    key={index}
                    className={cn(
                      "border-t border-border",
                      row.kind === "total" && "bg-muted font-semibold",
                    )}
                  >
                    <td className="px-3 py-2 font-mono font-semibold">
                      {row.kind === "total" ? "รวม" : row.sku}
                    </td>
                    <td className="px-3 py-2">{row.name ?? ""}</td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {formatNumber(row.qtyEa)}
                    </td>
                    <td
                      className="px-3 py-2 text-right tabular-nums"
                      data-testid={
                        row.kind === "total"
                          ? "portal-sales-revenue"
                          : undefined
                      }
                    >
                      {formatAmount(row.revenueThb)}
                      {row.rowsWithoutPrice > 0 ? (
                        <>
                          {" "}
                          <StatusBadge status="price.missing" />
                        </>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {formatAmount(row.costThb)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {formatAmount(row.grossProfitThb)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {row.marginPct === null
                        ? "-"
                        : `${row.marginPct.toLocaleString("th-TH")}%`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </TableCard>
          )}
        </section>
      ) : null}

      {params.tab === "value" ? (
        <section className="flex flex-col gap-3" data-testid="portal-value">
          {data.valueByActivity.filter((row) => row.kind === "row").length ===
          0 ? (
            <EmptyState
              icon={FileSpreadsheetIcon}
              title="ไม่มีการส่งออกในช่วงวันที่ที่เลือก"
            />
          ) : (
            <TableCard minWidth="min-w-[36rem]" testId="portal-value-table">
              <caption className="sr-only">มูลค่าเบิกออกตามกิจกรรม</caption>
              <thead>
                <tr className="bg-muted">
                  <Th en="Activity" th="กิจกรรม / แคมเปญ" />
                  <Th en="Issued (EA)" th="ส่งออก (EA)" right />
                  <Th en="Value (THB)" th="มูลค่า (บาท)" right />
                  <Th en="Documents" th="เอกสาร" right />
                </tr>
              </thead>
              <tbody>
                {data.valueByActivity.map((row, index) => (
                  <tr
                    key={index}
                    className={cn(
                      "border-t border-border",
                      row.kind === "total" && "bg-muted font-semibold",
                    )}
                  >
                    <td className="px-3 py-2">
                      {row.kind === "total"
                        ? "รวม"
                        : (row.activity ?? "(ไม่ระบุกิจกรรม)")}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {formatNumber(row.issuedEa)}
                    </td>
                    <td
                      className="px-3 py-2 text-right tabular-nums"
                      data-testid={
                        row.kind === "total" ? "portal-value-total" : undefined
                      }
                    >
                      {formatAmount(row.valueThb)}
                      {row.rowsWithoutCost > 0 ? (
                        <>
                          {" "}
                          <StatusBadge status="cost.missing" />
                        </>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {formatNumber(row.documents)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </TableCard>
          )}
        </section>
      ) : null}
    </div>
  );
}
