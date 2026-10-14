import {
  PackageIcon,
  PackagePlusIcon,
  PlusIcon,
  PrinterIcon,
  SearchIcon,
  UploadIcon,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { DataTable, type Column } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { NativeSelect } from "@/components/form-controls";
import { LinkButton } from "@/components/link-button";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { listCustomerOptions } from "@/features/customers/queries";
import {
  PAGE_SIZE,
  cursorFilter,
  decodeCursor,
  encodeCursor,
  searchFilter,
} from "@/features/products/search";
import { loadProductPrices, priceOf } from "@/features/products/prices";
import { logger } from "@/lib/logger";
import { createGuardedClient } from "@/lib/auth";
import { formatAmount, formatUnitCost, isFreePrice } from "@/lib/money";
import { formatPackQty } from "@/lib/uom";
import { uuid } from "@/lib/zod-helpers";

export const metadata: Metadata = { title: "สินค้า · Pinnacle Express" };

type ProductRow = {
  id: string;
  sku: string;
  name: string;
  unit: string;
  barcode: string | null;
  qr_code: string;
  is_active: boolean;
  track_lots: boolean;
  track_expiry: boolean;
  track_serial: boolean;
  standard_cost: number | null;
  selling_price: number | null;
  customers: { code: string } | null;
  isLow?: boolean;
  totalEa?: number;
  packUom?: string | null;
  packQty?: number | null;
};

// A catalogue row (docs/phase-3b F4): a thumbnail placeholder (images come in Phase 4), the name
// and the material code, the owner as a chip, the stock in EA and packs, the cost and the selling
// price, and the status. The name opens the product.
const COLUMNS: Column<ProductRow>[] = [
  {
    key: "product",
    header: "สินค้า",
    cell: (row) => (
      <span className="flex min-w-0 items-center gap-3 text-left">
        <span
          aria-hidden="true"
          className="flex size-11 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground"
        >
          <PackageIcon className="size-5" />
        </span>
        <span className="min-w-0">
          <Link
            href={`/products/${row.id}`}
            className="block max-w-[22rem] truncate font-semibold hover:underline"
            title={row.name}
          >
            {row.name}
          </Link>
          <span
            className="block font-mono text-[13px] whitespace-nowrap text-muted-foreground"
            title={row.sku}
          >
            {row.sku}
          </span>
        </span>
      </span>
    ),
  },
  {
    key: "customer",
    header: "เจ้าของ",
    cell: (row) => (
      <span
        className="inline-flex rounded-sm border border-border bg-muted px-2 font-mono text-[13px] font-medium"
        title={row.customers?.code ?? undefined}
      >
        {row.customers?.code ?? "-"}
      </span>
    ),
  },
  {
    key: "stock",
    header: "คงเหลือ",
    align: "right",
    cell: (row) => (
      <span data-testid="product-stock">
        <span className="font-semibold">
          {(row.totalEa ?? 0).toLocaleString("th-TH")} {row.unit}
        </span>
        {row.packUom ? (
          <span className="block text-[13px] text-muted-foreground">
            {formatPackQty(
              row.totalEa ?? 0,
              { uom: row.packUom, perUnit: row.packQty ?? null },
              row.unit,
            )}
          </span>
        ) : null}
      </span>
    ),
  },
  {
    key: "cost",
    header: "ต้นทุน (บาท)",
    align: "right",
    cell: (row) => formatUnitCost(row.standard_cost),
  },
  {
    key: "price",
    header: "ราคาขาย (บาท)",
    align: "right",
    cell: (row) =>
      row.selling_price === null ? (
        "-"
      ) : isFreePrice(row.selling_price) ? (
        <StatusBadge status="price.free" />
      ) : (
        formatAmount(row.selling_price)
      ),
  },
  {
    key: "status",
    header: "สถานะ",
    cell: (row) => (
      <span className="flex flex-wrap items-center gap-1.5">
        <StatusBadge status={row.is_active ? "active" : "inactive"} />
        {row.isLow ? <StatusBadge status="low-stock" /> : null}
      </span>
    ),
  },
];

type Params = Awaited<PageProps<"/products">["searchParams"]>;

function one(value: string | string[] | undefined): string {
  return typeof value === "string" ? value : "";
}

// Keyset pagination on (sku, id): stable and fast at any depth. Search, customer and status
// filters come from the URL and are validated here.
async function ProductList({ params }: { params: Params }) {
  const q = one(params.q);
  const customerParam = one(params.customer);
  const customerId = uuid.safeParse(customerParam).success ? customerParam : "";
  const active = ["active", "inactive"].includes(one(params.active))
    ? one(params.active)
    : "";
  const cursor = decodeCursor(one(params.after) || undefined);

  const lowOnly = one(params.low) === "1";

  const supabase = await createGuardedClient(["admin", "staff"]);
  // Products at or below their reorder point: a badge in the list and the "ใกล้หมด" filter.
  const lowResult = await supabase.rpc("low_stock_products", { p_limit: 500 });
  if (lowResult.error)
    logger.error("products.low_stock_failed", lowResult.error);
  const lowIds = new Set((lowResult.data ?? []).map((row) => row.product_id));
  let query = supabase
    .from("products")
    .select(
      "id, sku, name, unit, barcode, qr_code, is_active, track_lots, track_expiry, track_serial, customers(code)",
    )
    .order("sku", { ascending: true })
    .order("id", { ascending: true })
    .limit(PAGE_SIZE + 1);

  const search = searchFilter(q);
  if (search) query = query.or(search);
  if (customerId) query = query.eq("customer_id", customerId);
  if (active) query = query.eq("is_active", active === "active");
  if (lowOnly) query = query.in("id", [...lowIds]);
  if (cursor) query = query.or(cursorFilter(cursor));

  const { data, error } = await query;
  if (error) {
    logger.error("products.list_failed", error);
    return (
      <EmptyState
        icon={PackageIcon}
        title="โหลดรายการสินค้าไม่สำเร็จ กรุณาลองใหม่อีกครั้ง"
      />
    );
  }

  const hasMore = data.length > PAGE_SIZE;
  const page = data.slice(0, PAGE_SIZE) as unknown as Omit<
    ProductRow,
    "standard_cost" | "selling_price"
  >[];
  // The cost and the price have no select grant; staff read them by function (one call per page).
  const prices = await loadProductPrices(
    supabase,
    page.map((row) => row.id),
  );
  // The stock of the whole page in one query.
  const stockResult = await supabase.rpc("stock_for_products", {
    p_product_ids: page.map((row) => row.id),
  });
  if (stockResult.error)
    logger.error("products.stock_failed", stockResult.error);
  const stockById = new Map(
    (stockResult.data ?? []).map((row) => [row.product_id, row]),
  );
  const rows = page.map((row) => {
    const stock = stockById.get(row.id);
    const price = priceOf(prices, row.id);
    return {
      ...row,
      standard_cost: price.standardCost,
      selling_price: price.sellingPrice,
      isLow: lowIds.has(row.id),
      totalEa: Number(stock?.total_ea ?? 0),
      packUom: stock?.pack_uom ?? null,
      packQty: stock?.pack_qty_per_unit ?? null,
    };
  });
  const last = rows.at(-1);

  const base = new URLSearchParams();
  if (q) base.set("q", q);
  if (customerId) base.set("customer", customerId);
  if (active) base.set("active", active);
  if (lowOnly) base.set("low", "1");
  const next = new URLSearchParams(base);
  if (hasMore && last)
    next.set("after", encodeCursor({ sku: last.sku, id: last.id }));

  if (rows.length === 0) {
    return (
      <EmptyState
        icon={PackageIcon}
        title={
          q || customerId || active || lowOnly || cursor
            ? "ไม่พบสินค้าตามเงื่อนไขที่เลือก"
            : "ยังไม่มีสินค้า"
        }
        action={
          <LinkButton href="/products/new">
            <PackagePlusIcon aria-hidden="true" />
            เพิ่มสินค้า
          </LinkButton>
        }
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <DataTable
        caption="รายการสินค้า"
        columns={COLUMNS}
        rows={rows}
        getRowKey={(row) => row.id}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <LinkButton
          href={`/labels/products?ids=${rows.map((row) => row.id).join(",")}`}
          variant="secondary"
          prefetch={false}
        >
          <PrinterIcon aria-hidden="true" />
          พิมพ์ฉลากสินค้าในหน้านี้
        </LinkButton>
        {cursor ? (
          <LinkButton
            href={`/products?${base}`}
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
            href={`/products?${next}`}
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

async function Filters({ params }: { params: Params }) {
  const customers = await listCustomerOptions({ activeOnly: false });
  return (
    <form
      method="get"
      action="/products"
      className="mb-4 grid gap-3 rounded-xl border border-border bg-card p-4 md:grid-cols-[1fr_14rem_10rem_10rem_auto] md:items-end"
    >
      <label className="flex flex-col gap-1.5 text-base font-semibold">
        ค้นหา
        <Input
          name="q"
          defaultValue={one(params.q)}
          placeholder="รหัสสินค้า ชื่อ บาร์โค้ด หรือรหัส QR"
          autoComplete="off"
        />
      </label>
      <label className="flex flex-col gap-1.5 text-base font-semibold">
        เจ้าของสินค้า
        <NativeSelect name="customer" defaultValue={one(params.customer)}>
          <option value="">ทั้งหมด</option>
          {customers.map((customer) => (
            <option key={customer.id} value={customer.id}>
              {customer.code}
            </option>
          ))}
        </NativeSelect>
      </label>
      <label className="flex flex-col gap-1.5 text-base font-semibold">
        สถานะ
        <NativeSelect name="active" defaultValue={one(params.active)}>
          <option value="">ทั้งหมด</option>
          <option value="active">ใช้งาน</option>
          <option value="inactive">ปิดใช้งาน</option>
        </NativeSelect>
      </label>
      <label className="flex flex-col gap-1.5 text-base font-semibold">
        จำนวนสต็อก
        <NativeSelect name="low" defaultValue={one(params.low)}>
          <option value="">ทั้งหมด</option>
          <option value="1">ใกล้หมด</option>
        </NativeSelect>
      </label>
      <Button type="submit" variant="secondary">
        <SearchIcon aria-hidden="true" />
        ค้นหา
      </Button>
    </form>
  );
}

export default function ProductsPage(props: PageProps<"/products">) {
  return (
    <>
      <PageHeader
        title="สินค้า"
        actions={
          <>
            <LinkButton href="/products/import" variant="secondary">
              <UploadIcon aria-hidden="true" />
              นำเข้าจากไฟล์
            </LinkButton>
            <LinkButton href="/products/new">
              <PlusIcon aria-hidden="true" />
              เพิ่มสินค้า
            </LinkButton>
          </>
        }
      />
      <Suspense fallback={<Skeleton className="mb-4 h-28 w-full" />}>
        <FiltersFromParams searchParams={props.searchParams} />
      </Suspense>
      <Suspense fallback={<Skeleton className="h-64 w-full" />}>
        <ListFromParams searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}

async function FiltersFromParams({
  searchParams,
}: {
  searchParams: PageProps<"/products">["searchParams"];
}) {
  return <Filters params={await searchParams} />;
}

async function ListFromParams({
  searchParams,
}: {
  searchParams: PageProps<"/products">["searchParams"];
}) {
  return <ProductList params={await searchParams} />;
}
