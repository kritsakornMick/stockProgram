"use client";

import {
  ExternalLinkIcon,
  FileSpreadsheetIcon,
  PackageIcon,
  SearchIcon,
  TruckIcon,
} from "lucide-react";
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
import { PortalStockTable } from "@/features/portal/components/portal-stock-table";
import {
  PORTAL_SHOWN_ROWS,
  type PortalData,
  type PortalParams,
  type PortalTab,
} from "@/features/portal/types";
import { itemsText, itemsTotal } from "@/features/shipments/export-columns";
import { shipmentStatusKey } from "@/features/shipments/status";
import { PresetLinks } from "@/features/stock/components/preset-links";
import { carrierLabel, carrierTrackingUrl } from "@/lib/carriers";
import {
  formatBbd,
  formatDateCe,
  formatDateTime,
  formatNumber,
} from "@/lib/dates";
import { useLiveQuery } from "@/lib/realtime/use-live-query";
import { cn } from "@/lib/utils";

const TABS: { id: PortalTab; label: string }[] = [
  { id: "stock", label: "สต็อกของฉัน" },
  { id: "received", label: "สินค้าที่รับเข้า" },
  { id: "shipments", label: "รายการส่งของ" },
];

function tabHref(tab: PortalTab, params: PortalParams): string {
  const query = new URLSearchParams({ tab });
  if (tab === "stock") {
    if (params.q) query.set("q", params.q);
  } else {
    query.set("from", params.from);
    query.set("to", params.to);
    if (tab === "shipments" && params.q) query.set("q", params.q);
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
    <div className="relative overflow-x-auto rounded-xl border border-border bg-card">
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
  showOrders = false,
}: {
  initialData: PortalData;
  nowIso: string;
  // The orders and returns tabs belong to the "orders" feature switch.
  showOrders?: boolean;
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
  if (params.tab !== "stock") {
    exportQuery.set("from", params.from);
    exportQuery.set("to", params.to);
    if (params.tab === "shipments" && params.q) exportQuery.set("q", params.q);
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
          label="สินค้าคงเหลือ (EA)"
          value={formatNumber(k.totalEaOnHand)}
          hint={`รับเข้า ${formatNumber(k.receivedWeekEa)} · ส่งออก ${formatNumber(k.issuedWeekEa)} สัปดาห์นี้`}
        />
        <LiveKpiCard
          testId="portal-kpi-skus"
          label="สินค้าที่มีสต็อก"
          value={formatNumber(k.skusWithStock)}
          hint="รายการ (รหัสสินค้า) ที่มีของในคลัง"
        />
        <LiveKpiCard
          testId="portal-kpi-issued"
          label="ส่งออกสัปดาห์นี้ (EA)"
          value={formatNumber(k.issuedWeekEa)}
          hint={`รับเข้าสัปดาห์นี้ ${formatNumber(k.receivedWeekEa)}`}
        />
        <LiveKpiCard
          testId="portal-kpi-attention"
          label="ใกล้หมดอายุ"
          value={formatNumber(k.lotsNearBbd)}
          hint={`ภายใน 30 วัน · หมดอายุแล้ว ${formatNumber(k.expiredLots)} ล็อต`}
          danger={k.expiredLots > 0}
        />
      </div>

      <nav aria-label="หมวดข้อมูล" className="flex flex-wrap gap-2">
        <Link
          href="/portal/shipment-lines"
          prefetch={false}
          data-testid="portal-tab-shipment-lines"
          className="inline-flex min-h-12 items-center rounded-full border border-border bg-card px-4 font-semibold"
        >
          รายงานรับ-ส่งสินค้า
        </Link>
        {TABS.map((tab) => (
          <Link
            key={tab.id}
            href={tabHref(tab.id, params)}
            prefetch={false}
            aria-current={tab.id === params.tab ? "page" : undefined}
            data-testid={`portal-tab-${tab.id}`}
            className={cn(
              "inline-flex min-h-11 items-center rounded-full border px-4 text-base font-semibold",
              tab.id === params.tab
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-card hover:bg-muted",
            )}
          >
            {tab.label}
          </Link>
        ))}
        {(showOrders
          ? [
              { id: "orders", label: "ออเดอร์", href: "/portal/orders" },
              { id: "returns", label: "รับคืน", href: "/portal/returns" },
            ]
          : []
        ).map((tab) => (
          <Link
            key={tab.id}
            href={tab.href}
            prefetch={false}
            data-testid={`portal-tab-${tab.id}`}
            className="inline-flex min-h-11 items-center rounded-md border border-border bg-card px-4 text-base font-semibold hover:bg-muted"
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
              <PortalStockTable rows={data.stock} />
            </>
          )}
        </section>
      ) : null}

      {params.tab !== "stock" ? (
        <section className="flex flex-col gap-3">
          <PresetLinks
            basePath="/portal"
            params={{
              tab: params.tab,
              ...(params.tab === "shipments" && params.q
                ? { q: params.q }
                : {}),
            }}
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
            {params.tab === "shipments" ? (
              <label className="flex flex-col gap-1.5 text-base font-semibold">
                ค้นหา
                <Input
                  name="q"
                  defaultValue={params.q}
                  placeholder="เลขที่ ผู้รับ เลขพัสดุ รหัสสินค้า"
                  autoComplete="off"
                  className="w-64"
                />
              </label>
            ) : null}
            <Button type="submit" variant="secondary">
              <SearchIcon aria-hidden="true" />
              แสดง
            </Button>
            <ExportButton
              href={`/api/portal/${params.tab === "received" ? "received" : "shipments"}?${exportQuery}`}
            />
          </form>
        </section>
      ) : null}

      {params.tab === "received" ? (
        <section className="flex flex-col gap-3" data-testid="portal-received">
          {data.received.length === 0 ? (
            <EmptyState
              icon={FileSpreadsheetIcon}
              title="ไม่มีการรับสินค้าในช่วงวันที่ที่เลือก"
            />
          ) : (
            <>
              <ShownNote
                count={data.received.length}
                truncated={data.truncated}
              />
              <TableCard
                minWidth="min-w-[48rem]"
                testId="portal-received-table"
              >
                <caption className="sr-only">สินค้าที่รับเข้า</caption>
                <thead>
                  <tr className="bg-muted">
                    <Th en="Date of receive" th="วันที่รับ" />
                    <Th en="Material Code" th="รหัสสินค้า" />
                    <Th en="Material Description" th="ชื่อสินค้า" />
                    <Th en="BBD" th="วันหมดอายุ" />
                    <Th en="Qty in EA" th="จำนวน (EA)" right />
                    <Th
                      en="Invoice number from the brand owner"
                      th="เลขที่ Invoice เจ้าของสินค้า"
                    />
                  </tr>
                </thead>
                <tbody>
                  {data.received.map((row, index) => (
                    <tr key={index} className="border-t border-border">
                      <td className="px-3 py-2">
                        {formatDateCe(row.receivedDate)}
                      </td>
                      <td className="px-3 py-2 font-mono font-semibold">
                        {row.materialCode}
                      </td>
                      <td className="px-3 py-2">{row.description}</td>
                      <td className="px-3 py-2">{formatBbd(row.bbd)}</td>
                      <td className="px-3 py-2 text-right font-semibold text-success-soft-foreground tabular-nums">
                        +{formatNumber(Math.abs(row.qtyEa))}
                      </td>
                      <td className="px-3 py-2 font-mono">
                        {row.invoiceNo ?? "-"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </TableCard>
            </>
          )}
        </section>
      ) : null}

      {params.tab === "shipments" ? (
        <section className="flex flex-col gap-3" data-testid="portal-shipments">
          {data.shipments.length === 0 ? (
            <EmptyState
              icon={TruckIcon}
              title="ไม่มีรายการส่งของในช่วงวันที่ที่เลือก"
            />
          ) : (
            <>
              <ShownNote
                count={data.shipments.length}
                truncated={data.truncated}
              />
              <TableCard
                minWidth="min-w-[60rem]"
                testId="portal-shipments-table"
              >
                <caption className="sr-only">รายการส่งของ</caption>
                <thead>
                  <tr className="bg-muted">
                    <Th en="Shipment No." th="เลขที่" />
                    <Th en="Created" th="วันที่สร้าง" />
                    <Th en="Recipient" th="ผู้รับ" />
                    <Th en="Items" th="สินค้า" />
                    <Th en="Carrier / Tracking" th="ขนส่ง / เลขพัสดุ" />
                    <Th en="Status" th="สถานะ" />
                    <Th en="Activity" th="กิจกรรม" />
                    <Th en="Proofs" th="หลักฐาน" />
                  </tr>
                </thead>
                <tbody>
                  {data.shipments.map((row) => {
                    const link = carrierTrackingUrl(
                      row.carrier,
                      row.carrierTrackingNo,
                    );
                    return (
                      <tr
                        key={row.issueNo}
                        className="border-t border-border align-top"
                        data-shipment-status={row.status}
                      >
                        <td className="px-3 py-2 font-mono font-semibold">
                          {row.issueNo}
                        </td>
                        <td className="px-3 py-2">
                          {formatDateTime(row.createdAt)}
                        </td>
                        <td className="px-3 py-2">
                          <span className="block">{row.recipientName}</span>
                          {row.recipientPhone ? (
                            <span className="block font-mono text-[13px]">
                              {row.recipientPhone}
                            </span>
                          ) : null}
                          <span className="block text-[13px] text-muted-foreground">
                            {row.recipientAddress}
                            {row.recipientPostcode
                              ? ` ${row.recipientPostcode}`
                              : ""}
                          </span>
                        </td>
                        <td className="px-3 py-2">
                          <span className="block">{itemsText(row.items)}</span>
                          <span className="block text-[13px] text-muted-foreground">
                            รวม {formatNumber(itemsTotal(row.items))} ชิ้น
                          </span>
                        </td>
                        <td className="px-3 py-2">
                          {row.carrier ? carrierLabel(row.carrier) : "-"}
                          {row.carrierTrackingNo ? (
                            link ? (
                              <a
                                href={link}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex min-h-8 items-center gap-1 font-mono text-[13px] text-info hover:underline"
                                data-testid="portal-track-link"
                              >
                                {row.carrierTrackingNo}
                                <ExternalLinkIcon
                                  className="size-3.5"
                                  aria-hidden="true"
                                />
                              </a>
                            ) : (
                              <span className="block font-mono text-[13px]">
                                {row.carrierTrackingNo}
                              </span>
                            )
                          ) : null}
                        </td>
                        <td className="px-3 py-2">
                          <StatusBadge status={shipmentStatusKey(row.status)} />
                        </td>
                        <td className="px-3 py-2">{row.activityRef ?? "-"}</td>
                        <td className="px-3 py-2">
                          {row.proofCount > 0 ? (
                            <Link
                              href={`/portal/shipments/${encodeURIComponent(row.issueNo)}`}
                              prefetch={false}
                              className="inline-flex min-h-12 items-center text-info hover:underline"
                            >
                              หลักฐาน ({row.proofCount})
                            </Link>
                          ) : (
                            "-"
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </TableCard>
            </>
          )}
        </section>
      ) : null}
    </div>
  );
}
