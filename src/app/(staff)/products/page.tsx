import {
  PackageIcon,
  PackagePlusIcon,
  PrinterIcon,
  SearchIcon,
  UploadIcon,
} from "lucide-react";
import type { Metadata } from "next";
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
import { logger } from "@/lib/logger";
import { createGuardedClient } from "@/lib/auth";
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
  customers: { code: string } | null;
  isLow?: boolean;
};

function trackingSummary(row: ProductRow): string {
  const parts: string[] = [];
  if (row.track_lots) parts.push("ล็อต");
  if (row.track_expiry) parts.push("BBD");
  if (row.track_serial) parts.push("Serial");
  return parts.length > 0 ? parts.join(" · ") : "-";
}

const COLUMNS: Column<ProductRow>[] = [
  { key: "sku", header: "รหัสสินค้า", cell: (row) => row.sku, mono: true },
  { key: "name", header: "ชื่อสินค้า", cell: (row) => row.name },
  {
    key: "customer",
    header: "เจ้าของสินค้า",
    cell: (row) => row.customers?.code ?? "-",
    mono: true,
  },
  { key: "unit", header: "หน่วย", cell: (row) => row.unit },
  { key: "tracking", header: "ติดตาม", cell: trackingSummary },
  { key: "qr", header: "รหัส QR", cell: (row) => row.qr_code, mono: true },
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
  {
    key: "open",
    header: "ดู",
    cell: (row) => (
      <LinkButton href={`/products/${row.id}`} variant="secondary" size="sm">
        เปิด
      </LinkButton>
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
  const rows = (data.slice(0, PAGE_SIZE) as ProductRow[]).map((row) => ({
    ...row,
    isLow: lowIds.has(row.id),
  }));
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
        description="ค้นหาด้วยรหัสสินค้า ชื่อ บาร์โค้ด หรือรหัส QR"
        actions={
          <>
            <LinkButton href="/products/import" variant="secondary">
              <UploadIcon aria-hidden="true" />
              นำเข้าจากไฟล์
            </LinkButton>
            <LinkButton href="/products/new">
              <PackagePlusIcon aria-hidden="true" />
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
