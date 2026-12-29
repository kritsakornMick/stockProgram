import {
  HistoryIcon,
  PackageMinusIcon,
  PackagePlusIcon,
  PencilIcon,
  SlidersHorizontalIcon,
} from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { StockBadges } from "@/components/badge";
import { DataTable } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { LinkButton } from "@/components/link-button";
import { movementColumns } from "@/components/movement-columns";
import { PageHeader } from "@/components/page-header";
import { Pieces } from "@/components/pieces";
import { ProductThumb } from "@/components/product-thumb";
import { requireUser } from "@/lib/auth";
import { formatDateCe } from "@/lib/dates";
import { hrefWith, isUuid } from "@/lib/params";
import { getBalances, getProduct, productMovements } from "@/lib/queries";
import { bangkokDateString } from "@/lib/report-dates";

export const metadata: Metadata = { title: "สินค้า" };

const SHOWN = 30;

function Info({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-[13px] text-muted-foreground">{label}</dt>
      <dd className="text-base font-medium break-words">{children}</dd>
    </div>
  );
}

export default async function ProductPage({
  params,
}: PageProps<"/products/[id]">) {
  const user = await requireUser();
  const { id } = await params;
  const product = isUuid(id) ? await getProduct(id) : null;
  if (!product) notFound();
  const [balances, movements] = await Promise.all([
    getBalances(id),
    productMovements(id, SHOWN),
  ]);
  const today = bangkokDateString();

  return (
    <>
      <PageHeader
        title={product.name}
        backHref={hrefWith("/products", { category: product.categoryId })}
        backLabel={product.categoryName}
        actions={
          <>
            {product.isActive ? (
              <LinkButton href={`/receive?product=${id}`}>
                <PackagePlusIcon aria-hidden="true" />
                รับเข้า
              </LinkButton>
            ) : null}
            {product.qty > 0 ? (
              <LinkButton href={`/take-out?product=${id}`} variant="secondary">
                <PackageMinusIcon aria-hidden="true" />
                เบิกออก
              </LinkButton>
            ) : null}
            {user.role === "admin" ? (
              <LinkButton
                href={`/products/${id}/adjust`}
                variant="secondary"
                data-testid="adjust"
              >
                <SlidersHorizontalIcon aria-hidden="true" />
                ปรับยอด
              </LinkButton>
            ) : null}
            <LinkButton href={`/products/${id}/edit`} variant="secondary">
              <PencilIcon aria-hidden="true" />
              แก้ไข
            </LinkButton>
          </>
        }
      />

      <div className="mb-6 grid gap-4 lg:grid-cols-[1fr_22rem]">
        <section className="flex flex-col gap-5 rounded-xl border border-border bg-card p-5 sm:flex-row">
          <ProductThumb file={product.imageFile} className="size-40" />
          <dl className="grid flex-1 content-start gap-x-6 gap-y-3 sm:grid-cols-2">
            <Info label="รหัสสินค้า">
              <span className="font-mono">{product.code}</span>
            </Info>
            <Info label="บาร์โค้ด">
              <span className="font-mono">{product.barcode ?? "-"}</span>
            </Info>
            <Info label="หัวข้อ">{product.categoryName}</Info>
            <Info label="หน่วยนับ">
              {[
                product.piecesPerCarton
                  ? `1 ลัง = ${product.piecesPerCarton.toLocaleString("th-TH")} ชิ้น`
                  : null,
                product.piecesPerPack
                  ? `1 แพ็ค = ${product.piecesPerPack.toLocaleString("th-TH")} ชิ้น`
                  : null,
              ]
                .filter(Boolean)
                .join(" · ") || "ชิ้น"}
            </Info>
            <Info label="เตือนเมื่อเหลือไม่เกิน">
              {product.lowStockAt > 0
                ? `${product.lowStockAt.toLocaleString("th-TH")} ชิ้น`
                : "ไม่เตือน"}
            </Info>
            <Info label="วันหมดอายุ">
              {product.tracksExpiry ? "เก็บวันหมดอายุ" : "ไม่เก็บ"}
            </Info>
            {product.note ? <Info label="หมายเหตุ">{product.note}</Info> : null}
          </dl>
        </section>

        <section className="rounded-xl border border-border bg-card p-5">
          <h2 className="text-base font-semibold text-muted-foreground">
            คงเหลือ
          </h2>
          <Pieces
            qty={product.qty}
            sizes={product}
            className="mt-2 text-[26px] leading-normal text-bronze-strong"
          />
          <div className="mt-2">
            <StockBadges product={product} />
          </div>
          {product.tracksExpiry && balances.length > 0 ? (
            <ul className="mt-4 border-t border-border">
              {balances.map((balance) => (
                <li
                  key={balance.expiry ?? "none"}
                  className="flex items-start justify-between gap-3 border-b border-border py-2"
                >
                  <span>
                    {formatDateCe(balance.expiry)}
                    {balance.expiry && balance.expiry < today ? (
                      <strong className="block text-[13px] text-danger">
                        หมดอายุแล้ว
                      </strong>
                    ) : null}
                  </span>
                  <Pieces
                    qty={balance.qty}
                    sizes={product}
                    className="items-end"
                  />
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      </div>

      <h2 className="mb-3 text-xl font-bold">
        ความเคลื่อนไหวล่าสุด
        {movements.length === SHOWN ? (
          <span className="ml-2 text-base font-normal text-muted-foreground">
            {SHOWN} รายการล่าสุด ดูย้อนหลังได้ที่หน้าประวัติ
          </span>
        ) : null}
      </h2>
      {movements.length === 0 ? (
        <EmptyState icon={HistoryIcon} title="ยังไม่เคยรับเข้าหรือเบิกออก" />
      ) : (
        <DataTable
          caption="ความเคลื่อนไหวของสินค้านี้"
          columns={movementColumns({ product: false })}
          rows={movements}
          getRowKey={(row) => String(row.id)}
        />
      )}
    </>
  );
}
