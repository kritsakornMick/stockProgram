import { UserCheckIcon, UserXIcon } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { ConfirmAction } from "@/components/confirm-action";
import { PageHeader } from "@/components/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import {
  deactivateProductAction,
  reactivateProductAction,
} from "@/features/products/actions";
import { PackSizes } from "@/features/products/components/pack-sizes";
import { loadProductPrices, priceOf } from "@/features/products/prices";
import { ProductForm } from "@/features/products/components/product-form";
import { loadProductImageUrls } from "@/features/products/images";
import { getFeatures } from "@/lib/features.server";
import { photosEnabled } from "@/lib/r2";
import { logger } from "@/lib/logger";
import { createGuardedClient } from "@/lib/auth";
import { uuid } from "@/lib/zod-helpers";

export const metadata: Metadata = { title: "แก้ไขสินค้า · Pinnacle Express" };

async function EditProduct({
  params,
}: {
  params: PageProps<"/products/[id]/edit">["params"];
}) {
  const { id } = await params;
  if (!uuid.safeParse(id).success) notFound();

  const supabase = await createGuardedClient(["admin", "staff"]);
  const [product, uoms] = await Promise.all([
    supabase
      .from("products")
      .select(
        "id, customer_id, sku, name, description, unit, barcode, qr_code, reorder_point, track_lots, track_expiry, track_serial, is_active, created_at, updated_at, customers(code, name)",
      )
      .eq("id", id)
      .maybeSingle(),
    supabase
      .from("product_uoms")
      .select("id, uom, label, qty_per_unit, barcode, is_active")
      .eq("product_id", id)
      .order("qty_per_unit"),
  ]);
  if (product.error) logger.error("product.edit_failed", product.error);
  const row = product.data;
  if (!row) notFound();
  // The cost and the price have no select grant; staff read them by function.
  const price = priceOf(await loadProductPrices(supabase, [id]), id);
  const features = await getFeatures();
  const photo = photosEnabled()
    ? {
        currentUrl:
          (await loadProductImageUrls(supabase, [id])).get(id) ?? null,
      }
    : null;

  return (
    <div className="flex flex-col gap-8">
      <ProductForm
        mode="edit"
        photo={photo}
        defaults={{
          id: row.id,
          customerLabel: `${row.customers?.code ?? ""} · ${row.customers?.name ?? ""}`,
          sku: row.sku,
          name: row.name,
          description: row.description,
          unit: row.unit,
          barcode: row.barcode,
          reorderPoint: row.reorder_point,
          standardCost:
            price.standardCost === null ? "" : String(price.standardCost),
          sellingPrice:
            price.sellingPrice === null ? "" : String(price.sellingPrice),
          trackLots: row.track_lots,
          trackExpiry: row.track_expiry,
          trackSerial: row.track_serial,
        }}
      />

      {features.packSizes ? (
        <section className="flex max-w-3xl flex-col gap-3 border-t border-border pt-6">
          <h2 className="text-[22px] font-semibold">ขนาดบรรจุ</h2>
          <PackSizes
            productId={row.id}
            baseUnit={row.unit}
            rows={uoms.data ?? []}
          />
        </section>
      ) : null}

      <section className="flex max-w-2xl flex-col gap-3 border-t border-border pt-6">
        <h2 className="text-[22px] font-semibold">สถานะ</h2>
        <div>
          {row.is_active ? (
            <ConfirmAction
              triggerLabel="ปิดใช้งานสินค้า"
              triggerIcon={<UserXIcon aria-hidden="true" />}
              title="ปิดใช้งานสินค้านี้?"
              description="สินค้าจะไม่ถูกใช้ในงานใหม่ ประวัติเดิมยังอยู่ครบ เปิดใช้งานกลับได้"
              confirmLabel="ปิดใช้งาน"
              danger
              action={deactivateProductAction}
              fields={{ id: row.id }}
            />
          ) : (
            <ConfirmAction
              triggerLabel="เปิดใช้งานสินค้า"
              triggerIcon={<UserCheckIcon aria-hidden="true" />}
              triggerVariant="secondary"
              title="เปิดใช้งานสินค้านี้อีกครั้ง?"
              description="สินค้าจะกลับมาใช้ในงานใหม่ได้"
              confirmLabel="เปิดใช้งาน"
              action={reactivateProductAction}
              fields={{ id: row.id }}
            />
          )}
        </div>
      </section>
    </div>
  );
}

export default function EditProductPage(
  props: PageProps<"/products/[id]/edit">,
) {
  return (
    <>
      <PageHeader title="แก้ไขสินค้า" />
      <Suspense fallback={<Skeleton className="h-96 w-full max-w-2xl" />}>
        <EditProduct params={props.params} />
      </Suspense>
    </>
  );
}
