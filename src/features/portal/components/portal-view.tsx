"use client";

import {
  AlertTriangleIcon,
  CalendarClockIcon,
  InboxIcon,
  LayersIcon,
  PackageIcon,
  SearchXIcon,
  TruckIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import { ActiveFilters, type FilterChip } from "@/components/active-filters";
import { EmptyState } from "@/components/empty-state";
import { ExportButton } from "@/components/export-button";
import { FilterBar, FilterField } from "@/components/filter-bar";
import { LinkButton } from "@/components/link-button";
import { LiveKpiCard, type KpiTone } from "@/components/live-kpi-card";
import { LiveStatus } from "@/components/live-status";
import { SearchField } from "@/components/search-field";
import { Input } from "@/components/ui/input";
import { loadPortalAction } from "@/features/portal/actions";
import { portalDefaultRange } from "@/features/portal/dates";
import { PortalReceivedTable } from "@/features/portal/components/portal-received-table";
import { PortalShipmentsTable } from "@/features/portal/components/portal-shipments-table";
import {
  PortalStockTable,
  groupByProduct,
} from "@/features/portal/components/portal-stock-table";
import {
  PortalTabs,
  type PortalTabId,
} from "@/features/portal/components/portal-tabs";
import {
  PORTAL_SHOWN_ROWS,
  type PortalData,
  type PortalParams,
  type PortalTab,
} from "@/features/portal/types";
import { PresetLinks } from "@/features/stock/components/preset-links";
import { formatDate, formatNumber } from "@/lib/dates";
import { useLiveQuery } from "@/lib/realtime/use-live-query";
import { resolvePreset } from "@/lib/report-dates";

function portalHref(query: Record<string, string>): string {
  return `/portal?${new URLSearchParams(query)}`;
}

function tabHref(tab: PortalTab, params: PortalParams): string {
  const query: Record<string, string> = { tab };
  if (tab === "stock") {
    if (params.q) query.q = params.q;
  } else {
    query.from = params.from;
    query.to = params.to;
    if (tab === "shipments" && params.q) query.q = params.q;
  }
  return portalHref(query);
}

// "8 แถว" under the filters, or the note that only the first rows are shown.
function CountNote({ children }: { children: ReactNode }) {
  return (
    <p className="text-[14px] text-muted-foreground tabular-nums">{children}</p>
  );
}

function stockCountText(groups: readonly { rows: readonly unknown[] }[]) {
  const rows = groups.reduce((sum, group) => sum + group.rows.length, 0);
  const products = `${formatNumber(groups.length)} สินค้า`;
  return rows > groups.length
    ? `${products} (${formatNumber(rows)} ล็อต)`
    : products;
}

function TruncatedNote() {
  return (
    <CountNote>
      แสดง {formatNumber(PORTAL_SHOWN_ROWS)} แถวแรก ส่งออก Excel เพื่อดูทั้งหมด
    </CountNote>
  );
}

// The brand-owner dashboard (docs/phase-3 B4): read only, no edit control anywhere. The page is
// refreshed through realtime on stock_levels (and a 60 s poll); row-level security already limits
// which events this customer receives. Locations, staff names and money are never shown.
export function PortalView({
  initialData,
  nowIso,
  showOrders = false,
  showConsumers = false,
  customerName = "",
  userName = "",
  attentionOnly = false,
}: {
  initialData: PortalData;
  nowIso: string;
  // The orders and returns tabs belong to the "orders" feature switch.
  showOrders?: boolean;
  showConsumers?: boolean;
  customerName?: string;
  userName?: string;
  // Only the products whose nearest lot is expired or near its BBD (the "ใกล้หมดอายุ" card).
  attentionOnly?: boolean;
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
  const defaults = portalDefaultRange(now);
  const thisWeek = resolvePreset("this-week", now);

  const exportQuery = new URLSearchParams();
  if (params.tab === "stock" && params.q) exportQuery.set("q", params.q);
  if (params.tab !== "stock") {
    exportQuery.set("from", params.from);
    exportQuery.set("to", params.to);
    if (params.tab === "shipments" && params.q) exportQuery.set("q", params.q);
  }

  const attentionLots = k.lotsNearBbd + k.expiredLots;
  // The near-expiry card turns yellow (warning) as soon as a lot needs checking; its hint says how
  // many lots are already expired.
  const attentionTone: KpiTone = attentionLots > 0 ? "warning" : "default";

  const tabHrefs: Partial<Record<PortalTabId, string>> = {
    stock: tabHref("stock", params),
    received: tabHref("received", params),
    shipments: tabHref("shipments", params),
  };

  const isDefaultRange =
    params.from === defaults.from && params.to === defaults.to;
  const rangeChip: FilterChip = {
    key: "range",
    label: `${formatDate(params.from)} – ${formatDate(params.to)}`,
    removeHref: isDefaultRange
      ? undefined
      : portalHref({
          tab: params.tab,
          ...(params.tab === "shipments" && params.q ? { q: params.q } : {}),
        }),
  };
  const searchChip = (query: Record<string, string>): FilterChip[] =>
    params.q
      ? [
          {
            key: "q",
            label: `ค้นหา: ${params.q}`,
            removeHref: portalHref(query),
          },
        ]
      : [];

  const exportButton = (
    <ExportButton
      href={`/api/portal/${params.tab === "stock" ? "stock" : params.tab === "received" ? "received" : "shipments"}?${exportQuery}`}
    />
  );

  const dateFields = (
    <>
      <FilterField
        label="ตั้งแต่วันที่"
        htmlFor="portal-from"
        className="sm:w-44"
      >
        <Input
          id="portal-from"
          type="date"
          name="from"
          defaultValue={params.from}
          required
        />
      </FilterField>
      <FilterField label="ถึงวันที่" htmlFor="portal-to" className="sm:w-44">
        <Input
          id="portal-to"
          type="date"
          name="to"
          defaultValue={params.to}
          required
        />
      </FilterField>
    </>
  );

  const presets = (
    <PresetLinks
      basePath="/portal"
      variant="segmented"
      params={{
        tab: params.tab,
        ...(params.tab === "shipments" && params.q ? { q: params.q } : {}),
      }}
      from={params.from}
      to={params.to}
      now={now}
    />
  );

  const groups =
    params.tab === "stock" ? groupByProduct(data.stock, attentionOnly) : [];

  return (
    <div className="flex flex-col gap-5 md:gap-6" data-testid="portal">
      <header className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div className="min-w-0">
          {userName ? (
            <p className="text-[14px] font-medium text-muted-foreground">
              สวัสดี {userName}
            </p>
          ) : null}
          <h1 className="text-[24px] leading-tight font-bold md:text-[30px]">
            {customerName
              ? `ภาพรวมสต็อกของ${customerName}`
              : "ภาพรวมสต็อกของฉัน"}
          </h1>
        </div>
        <LiveStatus
          status={live.status}
          lastUpdatedAt={live.lastUpdatedAt}
          failed={live.failed}
          className="w-fit shrink-0 rounded-full border border-border bg-card px-3 py-1.5"
        />
      </header>

      <div className="grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-4">
        <LiveKpiCard
          testId="portal-kpi-total"
          icon={PackageIcon}
          label="สินค้าคงเหลือ (EA)"
          value={formatNumber(k.totalEaOnHand)}
          hint={`รับเข้า ${formatNumber(k.receivedWeekEa)} · ส่งออก ${formatNumber(k.issuedWeekEa)} สัปดาห์นี้`}
          href={portalHref({ tab: "stock" })}
          prefetch={false}
        />
        <LiveKpiCard
          testId="portal-kpi-skus"
          icon={LayersIcon}
          label="สินค้าที่มีสต็อก"
          value={formatNumber(k.skusWithStock)}
          hint="รายการ (รหัสสินค้า) ที่มีของในคลัง"
          href={portalHref({ tab: "stock" })}
          prefetch={false}
        />
        <LiveKpiCard
          testId="portal-kpi-issued"
          icon={TruckIcon}
          label="ส่งออกสัปดาห์นี้ (EA)"
          value={formatNumber(k.issuedWeekEa)}
          hint={`รับเข้าสัปดาห์นี้ ${formatNumber(k.receivedWeekEa)}`}
          href={portalHref({
            tab: "shipments",
            from: thisWeek.from,
            to: thisWeek.to,
          })}
          prefetch={false}
        />
        <LiveKpiCard
          testId="portal-kpi-attention"
          icon={
            attentionTone === "default" ? CalendarClockIcon : AlertTriangleIcon
          }
          tone={attentionTone}
          label="ล็อตใกล้หมดอายุ"
          value={formatNumber(k.lotsNearBbd)}
          hint={`ภายใน 30 วัน · หมดอายุแล้ว ${formatNumber(k.expiredLots)} ล็อต`}
          href={
            attentionLots > 0
              ? portalHref({ tab: "stock", expiry: "soon" })
              : undefined
          }
          prefetch={false}
        />
      </div>

      <PortalTabs
        active={params.tab}
        showOrders={showOrders}
        showConsumers={showConsumers}
        hrefs={tabHrefs}
        counts={{ stock: k.skusWithStock }}
      />

      {params.tab === "stock" ? (
        <section
          className="flex flex-col gap-3"
          data-testid="portal-stock"
          aria-label="สต็อกของฉัน"
        >
          <FilterBar
            action="/portal"
            hidden={
              <>
                <input type="hidden" name="tab" value="stock" />
                {attentionOnly ? (
                  <input type="hidden" name="expiry" value="soon" />
                ) : null}
              </>
            }
            search={
              <SearchField
                id="portal-q"
                defaultValue={params.q}
                placeholder="รหัสหรือชื่อสินค้า"
              />
            }
            submitLabel="ค้นหา"
            extra={exportButton}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <ActiveFilters
              chips={[
                ...searchChip({
                  tab: "stock",
                  ...(attentionOnly ? { expiry: "soon" } : {}),
                }),
                ...(attentionOnly
                  ? [
                      {
                        key: "expiry",
                        label: "เฉพาะใกล้หมดอายุและหมดอายุแล้ว",
                        removeHref: portalHref({
                          tab: "stock",
                          ...(params.q ? { q: params.q } : {}),
                        }),
                      },
                    ]
                  : []),
              ]}
              clearHref={portalHref({ tab: "stock" })}
            />
            {groups.length > 0 ? (
              data.truncated ? (
                <TruncatedNote />
              ) : (
                <CountNote>{stockCountText(groups)}</CountNote>
              )
            ) : null}
          </div>
          {groups.length === 0 ? (
            params.q || attentionOnly ? (
              <EmptyState
                icon={SearchXIcon}
                title={
                  attentionOnly && !params.q
                    ? "ไม่มีสินค้าที่ใกล้หมดอายุหรือหมดอายุแล้ว"
                    : "ไม่พบสินค้าที่ค้นหา"
                }
                description="ลองใช้คำค้นหาอื่น หรือล้างตัวกรองเพื่อดูสินค้าทั้งหมด"
                action={
                  <LinkButton
                    href={portalHref({ tab: "stock" })}
                    variant="secondary"
                    prefetch={false}
                  >
                    ดูสินค้าทั้งหมด
                  </LinkButton>
                }
              />
            ) : (
              <EmptyState
                icon={PackageIcon}
                title="ยังไม่มีสินค้าคงเหลือ"
                description="เมื่อคลังรับสินค้าของคุณเข้า รายการจะแสดงที่นี่โดยอัตโนมัติ"
              />
            )
          ) : (
            <PortalStockTable groups={groups} />
          )}
        </section>
      ) : null}

      {params.tab === "received" || params.tab === "shipments" ? (
        <section
          className="flex flex-col gap-3"
          data-testid={`portal-${params.tab}`}
          aria-label={
            params.tab === "received" ? "สินค้าที่รับเข้า" : "รายการส่งของ"
          }
        >
          <FilterBar
            action="/portal"
            hidden={<input type="hidden" name="tab" value={params.tab} />}
            presets={presets}
            fields={dateFields}
            activeCount={isDefaultRange ? 0 : 1}
            search={
              params.tab === "shipments" ? (
                <SearchField
                  id="portal-q"
                  defaultValue={params.q}
                  placeholder="เลขที่ ผู้รับ เลขพัสดุ รหัสสินค้า"
                />
              ) : undefined
            }
            extra={exportButton}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <ActiveFilters
              chips={[
                rangeChip,
                ...(params.tab === "shipments"
                  ? searchChip({
                      tab: "shipments",
                      from: params.from,
                      to: params.to,
                    })
                  : []),
              ]}
              clearHref={portalHref({ tab: params.tab })}
            />
            {(params.tab === "received"
              ? data.received.length
              : data.shipments.length) > 0 ? (
              data.truncated ? (
                <TruncatedNote />
              ) : (
                <CountNote>
                  {formatNumber(
                    params.tab === "received"
                      ? data.received.length
                      : data.shipments.length,
                  )}{" "}
                  {params.tab === "received" ? "แถว" : "รายการส่ง"}
                </CountNote>
              )
            ) : null}
          </div>
          {params.tab === "received" ? (
            data.received.length === 0 ? (
              <EmptyState
                icon={InboxIcon}
                title="ไม่มีการรับสินค้าในช่วงวันที่ที่เลือก"
                description="ลองเลือกช่วงวันที่ให้กว้างขึ้น เช่น เดือนที่แล้ว"
              />
            ) : (
              <PortalReceivedTable rows={data.received} />
            )
          ) : data.shipments.length === 0 ? (
            <EmptyState
              icon={TruckIcon}
              title={
                params.q
                  ? "ไม่พบรายการส่งที่ค้นหาในช่วงวันที่ที่เลือก"
                  : "ไม่มีรายการส่งของในช่วงวันที่ที่เลือก"
              }
              description={
                params.q
                  ? "ลองค้นหาด้วยเลขที่ ชื่อผู้รับ หรือเลขพัสดุ หรือเลือกช่วงวันที่ให้กว้างขึ้น"
                  : "ลองเลือกช่วงวันที่ให้กว้างขึ้น เช่น เดือนที่แล้ว"
              }
            />
          ) : (
            <PortalShipmentsTable rows={data.shipments} />
          )}
        </section>
      ) : null}
    </div>
  );
}
