import { PencilIcon } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { LinkButton } from "@/components/link-button";
import { LiveForProduct } from "@/components/live-for-id";
import { PageHeader } from "@/components/page-header";
import { ProductThumb } from "@/components/product-thumb";
import { StatusBadge } from "@/components/status-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { loadProductImageUrls } from "@/features/products/images";
import { loadProductPrices, priceOf } from "@/features/products/prices";
import { ProductCostTab } from "@/features/stock/components/product-cost-tab";
import { AddLotForm } from "@/features/products/components/add-lot-form";
import {
  ProductCardTab,
  ProductStockTab,
  ProductTabs,
  productTabOf,
} from "@/features/stock/components/product-stock-tabs";
import { formatBbd } from "@/lib/dates";
import { getFeatures } from "@/lib/features.server";
import { formatAmount, formatUnitCost } from "@/lib/money";
import type { RawParams } from "@/lib/search-params";
import { logger } from "@/lib/logger";
import { createGuardedClient, requireRole } from "@/lib/auth";
import { uuid } from "@/lib/zod-helpers";

export const metadata: Metadata = {
  title: "รายละเอียดสินค้า · Pinnacle Express",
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
      <dd className="text-base">{children}</dd>
    </div>
  );
}

async function ProductDetail({
  params,
  searchParams,
}: {
  params: PageProps<"/products/[id]">["params"];
  searchParams: PageProps<"/products/[id]">["searchParams"];
}) {
  const { id } = await params;
  if (!uuid.safeParse(id).success) notFound();
  const query: RawParams = await searchParams;
  const tab = productTabOf(query.tab);

  const user = await requireRole(["admin", "staff"]);
  const supabase = await createGuardedClient(["admin", "staff"]);
  const [product, lots, uoms] = await Promise.all([
    supabase
      .from("products")
      .select(
        "id, customer_id, sku, name, description, unit, barcode, qr_code, reorder_point, track_lots, track_expiry, track_serial, is_active, created_at, updated_at, customers(code, name)",
      )
      .eq("id", id)
      .maybeSingle(),
    supabase
      .from("lots")
      .select("id, lot_no, expiry_date")
      .eq("product_id", id)
      .order("expiry_date", { ascending: true, nullsFirst: false })
      .limit(200),
    supabase
      .from("product_uoms")
      .select("id, uom, label, qty_per_unit, barcode, is_active")
      .eq("product_id", id)
      .order("qty_per_unit"),
  ]);
  if (product.error) logger.error("product.detail_failed", product.error);
  const row = product.data;
  if (!row) notFound();
  // The cost and the price have no select grant; staff read them by function.
  const price = priceOf(await loadProductPrices(supabase, [id]), id);
  const features = await getFeatures();
  const imageUrl = (await loadProductImageUrls(supabase, [id])).get(id) ?? null;

  if (tab !== "info") {
    return (
      <div className="flex flex-col">
        <ProductTabs productId={id} current={tab} />
        {tab === "stock" ? (
          <ProductStockTab productId={id} />
        ) : tab === "cost" ? (
          <ProductCostTab
            productId={id}
            customerId={row.customer_id}
            standardCost={price.standardCost}
            unit={row.unit}
            canRevalue={user.adminRights && features.advancedTools}
          />
        ) : (
          <ProductCardTab productId={id} params={query} />
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      <ProductTabs productId={id} current="info" />
      <div className="flex flex-wrap items-center gap-3">
        <StatusBadge status={row.is_active ? "active" : "inactive"} />
        <span className="font-mono text-base">{row.customers?.code}</span>
        <span className="text-base text-muted-foreground">
          {row.customers?.name}
        </span>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_16rem]">
        <dl className="grid gap-4 rounded-xl border border-border bg-card p-4 sm:grid-cols-2 md:p-5">
          <Info label="รหัสสินค้า (ใช้เป็นบาร์โค้ด)">
            <span className="font-mono font-semibold">{row.sku}</span>
          </Info>
          <Info label="ชื่อสินค้า">{row.name}</Info>
          <Info label="รายละเอียดสินค้า">{row.description ?? "-"}</Info>
          <Info label="หน่วยนับ (หน่วยฐาน)">{row.unit}</Info>
          <Info label="บาร์โค้ด">
            <span className="font-mono">{row.barcode ?? "-"}</span>
          </Info>
          <Info label="ต้นทุนมาตรฐาน">
            {price.standardCost === null
              ? "-"
              : `${formatUnitCost(price.standardCost)} บาท/${row.unit}`}
          </Info>
          <Info label="ราคาขาย">
            {price.sellingPrice === null
              ? "-"
              : price.sellingPrice === 0
                ? "ไม่คิดราคา (0 บาท)"
                : `${formatAmount(price.sellingPrice)} บาท/${row.unit}`}
          </Info>
          <Info label="จุดสั่งเติม">
            {row.reorder_point.toLocaleString("th-TH")} {row.unit}
          </Info>
          <Info label="ติดตามล็อต">{row.track_lots ? "เปิด" : "ปิด"}</Info>
          <Info label="ติดตามวันหมดอายุ (BBD)">
            {row.track_expiry ? "เปิด" : "ปิด"}
          </Info>
          {features.serials ? (
            <Info label="ติดตาม Serial">
              {row.track_serial ? "เปิด" : "ปิด"}
            </Info>
          ) : null}
        </dl>

        <div className="flex flex-col items-center gap-3 rounded-xl border border-border bg-card p-4">
          <ProductThumb
            url={imageUrl}
            alt={row.name}
            className="size-44 rounded-xl"
          />
          <span
            data-testid="product-sku"
            className="font-mono text-base font-semibold"
          >
            {row.sku}
          </span>
        </div>
      </div>

      {features.packSizes ? (
        <section className="flex flex-col gap-3">
          <h2 className="text-[22px] font-semibold">ขนาดบรรจุ</h2>
          {(uoms.data ?? []).length === 0 ? (
            <p className="text-base text-muted-foreground">
              ยังไม่มีหน่วยบรรจุ (แก้ไขสินค้าเพื่อเพิ่ม)
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {(uoms.data ?? []).map((uom) => (
                <li
                  key={uom.id}
                  data-testid="pack-size"
                  className="rounded-md border border-border bg-card p-3 text-base"
                >
                  <span className="font-mono font-semibold">{uom.uom}</span>{" "}
                  {uom.label} = {uom.qty_per_unit.toLocaleString("th-TH")}{" "}
                  {row.unit}
                  {uom.is_active ? null : (
                    <span className="ml-2 text-muted-foreground">
                      (ปิดใช้งาน)
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      {row.track_lots ? (
        <section className="flex flex-col gap-3">
          <h2 className="text-[22px] font-semibold">ล็อต</h2>
          {(lots.data ?? []).length === 0 ? (
            <p className="text-base text-muted-foreground">ยังไม่มีล็อต</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {(lots.data ?? []).map((lot) => (
                <li
                  key={lot.id}
                  className="flex flex-wrap justify-between gap-2 rounded-md border border-border bg-card p-3 text-base"
                >
                  <span className="font-mono font-semibold">{lot.lot_no}</span>
                  <span>BBD / วันหมดอายุ: {formatBbd(lot.expiry_date)}</span>
                </li>
              ))}
            </ul>
          )}
          <div className="max-w-xl rounded-md border border-border bg-card p-4">
            <h3 className="mb-2 text-lg font-semibold">เพิ่มล็อต</h3>
            <AddLotForm productId={row.id} trackExpiry={row.track_expiry} />
          </div>
        </section>
      ) : null}
    </div>
  );
}

export default function ProductDetailPage(props: PageProps<"/products/[id]">) {
  return (
    <>
      <PageHeader
        title="รายละเอียดสินค้า"
        backHref="/products"
        backLabel="สินค้า"
        actions={
          <Suspense fallback={null}>
            <EditLink params={props.params} />
          </Suspense>
        }
      />
      <Suspense fallback={null}>
        <LiveForProduct params={props.params} />
      </Suspense>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <ProductDetail
          params={props.params}
          searchParams={props.searchParams}
        />
      </Suspense>
    </>
  );
}

async function EditLink({
  params,
}: {
  params: PageProps<"/products/[id]">["params"];
}) {
  const { id } = await params;
  return (
    <LinkButton href={`/products/${id}/edit`} variant="secondary">
      <PencilIcon aria-hidden="true" />
      แก้ไข
    </LinkButton>
  );
}
