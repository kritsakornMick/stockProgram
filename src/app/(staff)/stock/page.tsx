import { BoxesIcon, ScaleIcon, SearchIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { EmptyState } from "@/components/empty-state";
import { ExportButton } from "@/components/export-button";
import { NativeSelect } from "@/components/form-controls";
import { FeatureHubTabs } from "@/components/feature-hub-tabs";
import { STOCK_HUB_TABS } from "@/components/hub-tabs";
import { LinkButton } from "@/components/link-button";
import { LiveRefresh } from "@/components/live-refresh";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { listCustomerOptions } from "@/features/customers/queries";
import { loadProductImageUrls } from "@/features/products/images";
import {
  StockProductTable,
  type ProductStockRow,
} from "@/features/stock/components/stock-product-table";
import { listWarehouseOptions } from "@/features/stock/queries";
import {
  LOCATION_KINDS,
  parseStockFilters,
  stockFilterParams,
  type StockFilters,
} from "@/features/stock/stock-filters";
import { createGuardedClient } from "@/lib/auth";
import { getFeatures } from "@/lib/features.server";
import { ascCursorFilter, decodeCursor, encodeCursor } from "@/lib/cursor";
import { formatBbd } from "@/lib/dates";
import { formatAmount, formatUnitCost } from "@/lib/money";
import { logger } from "@/lib/logger";
import { textParam, type RawParams } from "@/lib/search-params";
import { locationKindStatus } from "@/lib/status";
import { expiryState } from "@/lib/uom";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "สต็อก · Pinnacle Express" };

const PAGE_SIZE = 50;

const KIND_LABELS = {
  storage: "จัดเก็บ",
  receiving: "รับเข้า",
  damaged: "ชำรุด",
  shipping: "รอส่ง",
} as const;

type View = "product" | "detail";

function viewOf(params: RawParams): View {
  return textParam(params.view) === "detail" ? "detail" : "product";
}

// The default view: one row per product, a row opens to its locations and lots (DESIGN v2.6).
async function ProductList({ params }: { params: RawParams }) {
  const filters = parseStockFilters(params);
  const after = textParam(params.after, 400);
  const supabase = await createGuardedClient(["admin", "staff"]);
  const features = await getFeatures();

  const [list, totals] = await Promise.all([
    supabase.rpc("stock_by_product", {
      p_customer_id: filters.customerId || undefined,
      p_warehouse_id: filters.warehouseId || undefined,
      p_search: filters.q || undefined,
      p_within_days: features.lots
        ? (filters.withinDays ?? undefined)
        : undefined,
      p_no_cost: filters.noCost || undefined,
      p_cursor: after || undefined,
      p_limit: PAGE_SIZE + 1,
    }),
    supabase.rpc("stock_on_hand_totals", {
      p_customer_id: filters.customerId || undefined,
      p_warehouse_id: filters.warehouseId || undefined,
      p_search: filters.q || undefined,
      p_within_days: features.lots
        ? (filters.withinDays ?? undefined)
        : undefined,
      p_no_cost: filters.noCost || undefined,
    }),
  ]);
  if (list.error) {
    logger.error("stock.product_list_failed", list.error);
    return (
      <EmptyState
        icon={BoxesIcon}
        title="โหลดรายการสต็อกไม่สำเร็จ กรุณาลองใหม่อีกครั้ง"
      />
    );
  }
  const hasMore = list.data.length > PAGE_SIZE;
  const shown = list.data.slice(0, PAGE_SIZE);
  // The photos of the whole page: one query and one batch of signed links, never one per row.
  const images = await loadProductImageUrls(
    supabase,
    shown.map((row) => row.product_id),
  );
  const rows: ProductStockRow[] = shown.map((row) => ({
    productId: row.product_id,
    sku: row.sku,
    name: row.product_name,
    unit: row.unit,
    customerCode: row.customer_code,
    totalEa: Number(row.total_ea),
    damagedEa: Number(row.damaged_ea),
    valueThb: Number(row.value_thb),
    rowsWithoutCost: Number(row.rows_without_cost),
    nearestExpiry: row.nearest_expiry,
    hasExpired: row.has_expired,
    hasSoon: row.has_soon,
    isLow: row.is_low,
    lotCount: Number(row.lot_count),
    locationCount: Number(row.location_count),
    packUom: row.pack_uom,
    packQtyPerUnit: row.pack_qty_per_unit,
    imageUrl: images.get(row.product_id) ?? null,
  }));
  const base = stockFilterParams(filters);
  const nextQuery = new URLSearchParams(base);
  const last = shown.at(-1);
  if (hasMore && last) nextQuery.set("after", last.sort_key);
  const total = totals.data?.[0];

  if (rows.length === 0) {
    return (
      <EmptyState
        icon={BoxesIcon}
        title={
          after || base.size > 0
            ? "ไม่พบสต็อกตามเงื่อนไขที่เลือก"
            : "ยังไม่มีสต็อก"
        }
        action={<LinkButton href="/receiving/quick">รับสินค้า</LinkButton>}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-base" data-testid="stock-totals">
          {total ? (
            <>
              รวมตามตัวกรอง:{" "}
              <strong className="tabular-nums">
                {Number(total.total_on_hand).toLocaleString("th-TH")}
              </strong>{" "}
              ชิ้น · {Number(total.product_count).toLocaleString("th-TH")}{" "}
              สินค้า · มูลค่า{" "}
              <strong className="tabular-nums" data-testid="stock-total-value">
                {formatAmount(total.total_value_thb)}
              </strong>{" "}
              บาท
              {features.lots && Number(total.expired_lots) > 0
                ? ` · หมดอายุ ${Number(total.expired_lots).toLocaleString("th-TH")} ล็อต`
                : ""}
              {features.lots && Number(total.soon_lots) > 0
                ? ` · ใกล้หมดอายุ ${Number(total.soon_lots).toLocaleString("th-TH")} ล็อต`
                : ""}
              {Number(total.rows_without_cost) > 0
                ? ` · ไม่มีต้นทุน ${Number(total.rows_without_cost).toLocaleString("th-TH")} แถว`
                : ""}
            </>
          ) : null}
        </p>
        <ExportButton href={`/api/stock/export?${base}`} />
      </div>

      <StockProductTable rows={rows} warehouseId={filters.warehouseId} />

      <div className="flex flex-wrap items-center justify-between gap-3">
        {after ? (
          <LinkButton
            href={`/stock?${base}`}
            variant="secondary"
            prefetch={false}
          >
            กลับไปหน้าแรกของรายการ
          </LinkButton>
        ) : (
          <span />
        )}
        {hasMore ? (
          <LinkButton
            href={`/stock?${nextQuery}`}
            variant="secondary"
            prefetch={false}
          >
            หน้าถัดไป
          </LinkButton>
        ) : null}
      </div>
    </div>
  );
}

// The detailed view: one row per location and lot.
async function StockList({ params }: { params: RawParams }) {
  const filters = parseStockFilters(params);
  const cursor = decodeCursor(textParam(params.after, 600));
  const supabase = await createGuardedClient(["admin", "staff"]);
  const features = await getFeatures();

  let query = supabase
    .from("v_stock_on_hand")
    .select(
      "stock_level_id, sku, product_name, unit, customer_code, warehouse_code, location_code, location_kind, lot_no, expiry_date, days_to_expiry, on_hand, unit_cost, value_thb",
    )
    .order("sku", { ascending: true })
    .order("stock_level_id", { ascending: true })
    .limit(PAGE_SIZE + 1);
  if (filters.customerId) query = query.eq("customer_id", filters.customerId);
  if (filters.warehouseId)
    query = query.eq("warehouse_id", filters.warehouseId);
  if (filters.kind) query = query.eq("location_kind", filters.kind);
  if (filters.q) {
    query = query.or(
      `sku.ilike.*${filters.q}*,product_name.ilike.*${filters.q}*`,
    );
  }
  if (filters.withinDays !== null)
    query = query.lte("days_to_expiry", filters.withinDays);
  if (filters.noCost) query = query.is("unit_cost", null);
  if (cursor)
    query = query.or(ascCursorFilter("sku", cursor, "stock_level_id"));

  const [{ data, error }, totals] = await Promise.all([
    query,
    supabase.rpc("stock_on_hand_totals", {
      p_customer_id: filters.customerId || undefined,
      p_warehouse_id: filters.warehouseId || undefined,
      p_location_kind: filters.kind || undefined,
      p_search: filters.q || undefined,
      p_within_days: filters.withinDays ?? undefined,
      p_no_cost: filters.noCost || undefined,
    }),
  ]);
  if (error) {
    logger.error("stock.list_failed", error);
    return (
      <EmptyState
        icon={BoxesIcon}
        title="โหลดรายการสต็อกไม่สำเร็จ กรุณาลองใหม่อีกครั้ง"
      />
    );
  }

  const hasMore = data.length > PAGE_SIZE;
  const rows = data.slice(0, PAGE_SIZE);
  const last = rows.at(-1);
  const base = stockFilterParams(filters);
  base.set("view", "detail");
  const next = new URLSearchParams(base);
  if (hasMore && last?.stock_level_id) {
    next.set(
      "after",
      encodeCursor({ t: last.sku ?? "", id: last.stock_level_id }),
    );
  }
  const total = totals.data?.[0];

  if (rows.length === 0) {
    return (
      <EmptyState
        icon={BoxesIcon}
        title={
          cursor || base.size > 0
            ? "ไม่พบสต็อกตามเงื่อนไขที่เลือก"
            : "ยังไม่มีสต็อก"
        }
        action={
          features.invoiceReceiving ? (
            <LinkButton href="/receiving/new">สร้างใบรับสินค้า</LinkButton>
          ) : (
            <LinkButton href="/receiving/quick">รับสินค้า</LinkButton>
          )
        }
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-base" data-testid="stock-totals">
          {total ? (
            <>
              รวมตามตัวกรอง:{" "}
              <strong className="tabular-nums">
                {Number(total.total_on_hand).toLocaleString("th-TH")}
              </strong>{" "}
              ชิ้น · {Number(total.product_count).toLocaleString("th-TH")}{" "}
              สินค้า · {Number(total.row_count).toLocaleString("th-TH")} แถว
              {Number(total.expired_lots) > 0
                ? ` · หมดอายุ ${Number(total.expired_lots).toLocaleString("th-TH")} ล็อต`
                : ""}
              {Number(total.soon_lots) > 0
                ? ` · ใกล้หมดอายุ ${Number(total.soon_lots).toLocaleString("th-TH")} ล็อต`
                : ""}
            </>
          ) : null}
        </p>
        <ExportButton href={`/api/stock/export?${base}`} />
      </div>

      <div className="relative overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full min-w-[56rem] text-left text-[14px]">
          <caption className="sr-only">สต็อกคงเหลือ</caption>
          <thead>
            <tr className="sticky top-0 bg-muted text-[13px] font-semibold">
              <th scope="col" className="px-3 py-2.5">
                รหัสสินค้า
              </th>
              <th scope="col" className="px-3 py-2.5">
                ชื่อสินค้า
              </th>
              <th scope="col" className="px-3 py-2.5">
                เจ้าของ
              </th>
              <th scope="col" className="px-3 py-2.5">
                ตำแหน่ง
              </th>
              {features.lots ? (
                <>
                  <th scope="col" className="px-3 py-2.5">
                    เลขล็อต
                  </th>
                  <th scope="col" className="px-3 py-2.5">
                    BBD
                  </th>
                </>
              ) : null}
              <th scope="col" className="px-3 py-2.5 text-right">
                คงเหลือ
              </th>
              <th scope="col" className="px-3 py-2.5 text-right">
                ต้นทุน/EA
              </th>
              <th scope="col" className="px-3 py-2.5 text-right">
                มูลค่า (บาท)
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const state = expiryState(row.days_to_expiry);
              return (
                <tr
                  key={row.stock_level_id}
                  data-expiry={state}
                  className={cn(
                    "border-t border-border",
                    state === "expired" && "bg-danger-soft",
                    state === "soon" && "bg-warning-soft",
                  )}
                >
                  <td className="px-3 py-2.5 font-mono font-semibold">
                    {row.sku}
                  </td>
                  <td className="px-3 py-2.5">{row.product_name}</td>
                  <td className="px-3 py-2.5 font-mono">{row.customer_code}</td>
                  <td className="px-3 py-2.5">
                    <span className="font-mono">
                      {row.warehouse_code} / {row.location_code}
                    </span>{" "}
                    {row.location_kind && row.location_kind !== "storage" ? (
                      <StatusBadge
                        status={locationKindStatus(row.location_kind)}
                      />
                    ) : null}
                  </td>
                  {features.lots ? (
                    <>
                      <td className="px-3 py-2.5 font-mono">
                        {row.lot_no ?? "-"}
                      </td>
                      <td className="px-3 py-2.5">
                        {formatBbd(row.expiry_date)}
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
                      </td>
                    </>
                  ) : null}
                  <td className="px-3 py-2.5 text-right font-semibold tabular-nums">
                    {(row.on_hand ?? 0).toLocaleString("th-TH")} {row.unit}
                  </td>
                  {row.unit_cost === null ? (
                    <td
                      colSpan={2}
                      className="px-3 py-2.5 text-right"
                      data-testid="no-cost"
                    >
                      <StatusBadge status="cost.missing" />
                    </td>
                  ) : (
                    <>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        {formatUnitCost(row.unit_cost)}
                      </td>
                      <td
                        className="px-3 py-2.5 text-right tabular-nums"
                        data-testid="row-value"
                      >
                        {formatAmount(row.value_thb)}
                      </td>
                    </>
                  )}
                </tr>
              );
            })}
          </tbody>
          {total ? (
            <tfoot>
              <tr className="border-t-2 border-border bg-muted font-semibold">
                <td
                  colSpan={features.lots ? 6 : 4}
                  className="px-3 py-2.5 text-right"
                >
                  รวมทั้งหมดตามตัวกรอง
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums">
                  {Number(total.total_on_hand).toLocaleString("th-TH")}
                </td>
                <td className="px-3 py-2.5" />
                <td
                  className="px-3 py-2.5 text-right tabular-nums"
                  data-testid="stock-total-value"
                >
                  {formatAmount(total.total_value_thb)}
                </td>
              </tr>
            </tfoot>
          ) : null}
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        {cursor ? (
          <LinkButton
            href={`/stock?${base}`}
            variant="secondary"
            prefetch={false}
          >
            กลับไปหน้าแรกของรายการ
          </LinkButton>
        ) : (
          <span />
        )}
        {hasMore ? (
          <LinkButton
            href={`/stock?${next}`}
            variant="secondary"
            prefetch={false}
          >
            หน้าถัดไป
          </LinkButton>
        ) : null}
      </div>
    </div>
  );
}

async function Filters({
  filters,
  view,
}: {
  filters: StockFilters;
  view: View;
}) {
  const [customers, warehouses, features] = await Promise.all([
    listCustomerOptions({ activeOnly: false }),
    listWarehouseOptions(),
    getFeatures(),
  ]);
  return (
    <form
      method="get"
      action="/stock"
      className="grid gap-3 rounded-xl border border-border bg-card p-4 md:grid-cols-3 lg:grid-cols-[1fr_1fr_1fr_1.4fr_1fr_auto] lg:items-end"
    >
      <label className="flex flex-col gap-1.5 text-base font-semibold">
        เจ้าของสินค้า
        <NativeSelect name="customer" defaultValue={filters.customerId}>
          <option value="">ทั้งหมด</option>
          {customers.map((customer) => (
            <option key={customer.id} value={customer.id}>
              {customer.code}
            </option>
          ))}
        </NativeSelect>
      </label>
      <label className="flex flex-col gap-1.5 text-base font-semibold">
        คลัง
        <NativeSelect name="warehouse" defaultValue={filters.warehouseId}>
          <option value="">ทั้งหมด</option>
          {warehouses.map((warehouse) => (
            <option key={warehouse.id} value={warehouse.id}>
              {warehouse.code}
            </option>
          ))}
        </NativeSelect>
      </label>
      <input type="hidden" name="view" value={view} />
      {view === "detail" ? (
        <label className="flex flex-col gap-1.5 text-base font-semibold">
          ชนิดตำแหน่ง
          <NativeSelect name="kind" defaultValue={filters.kind}>
            <option value="">ทั้งหมด</option>
            {LOCATION_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {KIND_LABELS[kind]}
              </option>
            ))}
          </NativeSelect>
        </label>
      ) : null}
      <label className="flex flex-col gap-1.5 text-base font-semibold">
        ค้นหา
        <Input
          name="q"
          defaultValue={filters.q}
          placeholder="รหัสหรือชื่อสินค้า"
          autoComplete="off"
        />
      </label>
      {features.lots ? (
        <label className="flex flex-col gap-1.5 text-base font-semibold">
          BBD ภายใน (วัน)
          <Input
            name="within"
            inputMode="numeric"
            defaultValue={filters.withinDays ?? ""}
            placeholder="เช่น 30"
            autoComplete="off"
          />
        </label>
      ) : null}
      <label className="flex min-h-11 items-center gap-2 text-base font-semibold">
        <input
          type="checkbox"
          name="nocost"
          value="1"
          defaultChecked={filters.noCost}
          className="size-5 accent-primary"
        />
        เฉพาะที่ไม่มีต้นทุน
      </label>
      <Button type="submit" variant="secondary">
        <SearchIcon aria-hidden="true" />
        ค้นหา
      </Button>
    </form>
  );
}

async function FiltersFromParams({
  searchParams,
}: {
  searchParams: PageProps<"/stock">["searchParams"];
}) {
  const params = await searchParams;
  return <Filters filters={parseStockFilters(params)} view={viewOf(params)} />;
}

// "ตามสินค้า" (one row per product, the default) or "ตามตำแหน่ง/ล็อต" (one row per location and lot).
async function ViewToggle({
  searchParams,
}: {
  searchParams: PageProps<"/stock">["searchParams"];
}) {
  const params = await searchParams;
  const view = viewOf(params);
  const base = stockFilterParams(parseStockFilters(params));
  const link = (target: View) => {
    const query = new URLSearchParams(base);
    if (target === "detail") query.set("view", "detail");
    return `/stock?${query}`;
  };
  return (
    <nav aria-label="มุมมองสต็อก" className="flex gap-2">
      {(
        [
          ["product", "ตามสินค้า"],
          ["detail", "ตามตำแหน่ง/ล็อต"],
        ] as const
      ).map(([id, label]) => (
        <Link
          key={id}
          href={link(id)}
          prefetch={false}
          aria-current={view === id ? "page" : undefined}
          data-testid={`view-${id}`}
          className={cn(
            "inline-flex min-h-11 items-center rounded-full border px-4 text-base font-semibold",
            view === id
              ? "border-primary bg-primary text-primary-foreground"
              : "border-border bg-card hover:bg-muted",
          )}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}

async function ListFromParams({
  searchParams,
}: {
  searchParams: PageProps<"/stock">["searchParams"];
}) {
  const params = await searchParams;
  return viewOf(params) === "detail" ? (
    <StockList params={params} />
  ) : (
    <ProductList params={params} />
  );
}

export default function StockPage(props: PageProps<"/stock">) {
  return (
    <>
      <PageHeader
        title="สต็อกคงเหลือ"
        actions={
          <LinkButton
            href="/stock/adjust"
            variant="secondary"
            data-testid="stock-adjust"
          >
            <ScaleIcon aria-hidden="true" />
            ปรับยอด
          </LinkButton>
        }
      />
      <Suspense fallback={null}>
        <FeatureHubTabs
          tabs={STOCK_HUB_TABS}
          gates={{ counts: "counts" }}
          active="stock"
          label="หมวดสต็อก"
        />
      </Suspense>
      <LiveRefresh
        liveKey="stock-list"
        subscriptions={[{ table: "stock_levels" }]}
        className="mb-3"
      />
      <div className="mb-4 flex flex-col gap-3">
        <Suspense fallback={<Skeleton className="h-11 w-72" />}>
          <ViewToggle searchParams={props.searchParams} />
        </Suspense>
        <Suspense fallback={<Skeleton className="h-28 w-full" />}>
          <FiltersFromParams searchParams={props.searchParams} />
        </Suspense>
      </div>
      <Suspense fallback={<Skeleton className="h-64 w-full" />}>
        <ListFromParams searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}
