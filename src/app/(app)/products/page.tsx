import {
  FileUpIcon,
  PackagePlusIcon,
  PackageSearchIcon,
  PlusIcon,
  SearchIcon,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { StockBadges } from "@/components/badge";
import { CategoryChips } from "@/components/category-chips";
import { DataTable, type Column } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { ExportButton } from "@/components/export-button";
import { NativeSelect } from "@/components/form-controls";
import { LinkButton } from "@/components/link-button";
import { PageHeader } from "@/components/page-header";
import { Pager } from "@/components/pager";
import { Pieces } from "@/components/pieces";
import { ProductThumb } from "@/components/product-thumb";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { requireUser } from "@/lib/auth";
import { formatDateCe } from "@/lib/dates";
import { hrefWith, numberParam, textParam } from "@/lib/params";
import { listCategories, listProducts, type ProductRow } from "@/lib/queries";

export const metadata: Metadata = { title: "สินค้าและสต็อก" };

const PAGE_SIZE = 50;
const STATUSES = {
  low: "ใกล้หมด",
  expiry: "ใกล้หมดอายุ / หมดอายุแล้ว",
  closed: "ปิดใช้งานแล้ว",
} as const;

const COLUMNS: Column<ProductRow>[] = [
  {
    key: "product",
    header: "สินค้า",
    cell: (row) => (
      <Link
        href={`/products/${row.id}`}
        className="flex items-center gap-3 text-left hover:underline"
      >
        <ProductThumb file={row.imageFile} />
        <span className="min-w-0">
          <span className="block font-semibold">{row.name}</span>
          <span className="font-mono text-[13px] text-muted-foreground">
            {row.code}
          </span>
        </span>
      </Link>
    ),
  },
  { key: "category", header: "หัวข้อ", cell: (row) => row.categoryName },
  {
    key: "qty",
    header: "คงเหลือ",
    align: "right",
    cell: (row) => <Pieces qty={row.qty} sizes={row} />,
  },
  {
    key: "expiry",
    header: "หมดอายุเร็วสุด",
    cell: (row) => formatDateCe(row.nextExpiry),
  },
  {
    key: "status",
    header: "สถานะ",
    cell: (row) => <StockBadges product={row} />,
  },
];

export default async function ProductsPage({
  searchParams,
}: PageProps<"/products">) {
  const user = await requireUser();
  const raw = await searchParams;
  const q = textParam(raw.q);
  const category = numberParam(raw.category, 1, 1000);
  const statusText = textParam(raw.status);
  const status =
    statusText in STATUSES ? (statusText as keyof typeof STATUSES) : null;
  const page = numberParam(raw.page, 1, 10_000) ?? 1;

  const [categories, rows] = await Promise.all([
    listCategories(),
    listProducts(
      { q, categoryId: category, status },
      { size: PAGE_SIZE, number: page },
    ),
  ]);
  const params = { category, q, status };
  const filtered = q !== "" || category !== null || status !== null;

  return (
    <>
      <PageHeader
        title="สินค้าและสต็อก"
        actions={
          <>
            {user.role === "admin" ? (
              <LinkButton href="/products/import" variant="secondary">
                <FileUpIcon aria-hidden="true" />
                เพิ่มจากไฟล์ Excel
              </LinkButton>
            ) : null}
            <LinkButton
              href={hrefWith("/products/new", { category })}
              data-testid="new-product"
            >
              <PlusIcon aria-hidden="true" />
              เพิ่มสินค้า
            </LinkButton>
          </>
        }
      />
      <CategoryChips
        path="/products"
        params={{ q, status }}
        categories={categories}
        current={category}
      />
      <form className="mb-4 flex flex-wrap items-end gap-2">
        {category ? (
          <input type="hidden" name="category" value={category} />
        ) : null}
        <Input
          name="q"
          defaultValue={q}
          placeholder="ค้นหาชื่อ รหัส หรือบาร์โค้ด"
          aria-label="ค้นหาสินค้า"
          autoComplete="off"
          className="max-w-md flex-1 basis-60"
        />
        <NativeSelect
          name="status"
          defaultValue={status ?? ""}
          aria-label="สถานะ"
          className="w-auto"
        >
          <option value="">ทุกสถานะ</option>
          {Object.entries(STATUSES).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </NativeSelect>
        <Button type="submit" variant="secondary">
          <SearchIcon aria-hidden="true" />
          ค้นหา
        </Button>
        <div className="ml-auto">
          <ExportButton href={hrefWith("/api/export/stock", params)} />
        </div>
      </form>

      {rows.length === 0 ? (
        <EmptyState
          icon={filtered ? PackageSearchIcon : PackagePlusIcon}
          title={filtered ? "ไม่พบสินค้าตามที่ค้นหา" : "ยังไม่มีสินค้า"}
          description={
            filtered
              ? "ลองเปลี่ยนคำค้นหา หัวข้อ หรือสถานะ"
              : "เพิ่มทีละรายการ หรือเพิ่มหลายรายการพร้อมกันจากไฟล์ Excel"
          }
        />
      ) : (
        <DataTable
          caption="สินค้าและจำนวนคงเหลือ"
          columns={COLUMNS}
          rows={rows.slice(0, PAGE_SIZE)}
          getRowKey={(row) => row.id}
        />
      )}
      <Pager
        path="/products"
        params={params}
        page={page}
        hasNext={rows.length > PAGE_SIZE}
      />
    </>
  );
}
