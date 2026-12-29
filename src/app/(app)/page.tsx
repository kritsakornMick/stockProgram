import {
  CalendarClockIcon,
  PackageMinusIcon,
  PackagePlusIcon,
  TriangleAlertIcon,
} from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { ExpiredBadge, KindBadge } from "@/components/badge";
import { LinkButton } from "@/components/link-button";
import { PageHeader } from "@/components/page-header";
import { requireUser } from "@/lib/auth";
import { formatDateCe, formatDateTime } from "@/lib/dates";
import {
  categoryTotals,
  EXPIRY_WARNING_DAYS,
  expiringGoods,
  listProducts,
  recentDocuments,
} from "@/lib/queries";
import { formatPieces } from "@/lib/units";

function Panel({
  title,
  icon,
  more,
  children,
}: {
  title: string;
  icon?: ReactNode;
  more: { href: string; label: string };
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col rounded-xl border border-border bg-card">
      <header className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
        <h2 className="flex items-center gap-2 text-lg font-bold">
          {icon}
          {title}
        </h2>
        <Link
          href={more.href}
          className="text-base font-medium whitespace-nowrap text-info hover:underline"
        >
          {more.label}
        </Link>
      </header>
      {children}
    </section>
  );
}

function Nothing({ children }: { children: string }) {
  return <p className="px-4 py-6 text-muted-foreground">{children}</p>;
}

const ROW =
  "flex items-center justify-between gap-3 border-t border-border px-4 py-2.5 first:border-t-0 hover:bg-muted";

export default async function HomePage() {
  const user = await requireUser();
  const [categories, low, expiring, documents] = await Promise.all([
    categoryTotals(),
    listProducts({ status: "low" }, { size: 5, number: 1 }),
    expiringGoods(5),
    recentDocuments(6),
  ]);
  return (
    <>
      <PageHeader
        title="หน้าแรก"
        description={`สวัสดี ${user.fullName}`}
        actions={
          <>
            <LinkButton href="/receive" size="lg">
              <PackagePlusIcon aria-hidden="true" />
              รับเข้า
            </LinkButton>
            <LinkButton href="/take-out" size="lg" variant="secondary">
              <PackageMinusIcon aria-hidden="true" />
              เบิกออก
            </LinkButton>
          </>
        }
      />

      <section
        aria-label="หัวข้อสินค้า"
        className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4"
      >
        {categories.map((category) => (
          <Link
            key={category.id}
            href={`/products?category=${category.id}`}
            className="flex flex-col rounded-xl border border-border bg-card p-4 outline-none hover:border-primary focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="text-base font-bold">{category.name}</span>
            <span className="text-sm text-muted-foreground">
              {category.description}
            </span>
            <span className="mt-auto pt-3 text-[28px] leading-tight font-bold text-bronze-strong tabular-nums">
              {category.pieces.toLocaleString("th-TH")}
              <span className="ml-1.5 text-base font-medium text-muted-foreground">
                ชิ้น
              </span>
            </span>
            <span className="text-sm text-muted-foreground">
              {category.products.toLocaleString("th-TH")} สินค้า
            </span>
          </Link>
        ))}
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel
          title="ใกล้หมด"
          icon={<TriangleAlertIcon className="size-5" aria-hidden="true" />}
          more={{ href: "/products?status=low", label: "ดูทั้งหมด" }}
        >
          {low.length === 0 ? (
            <Nothing>ไม่มีสินค้าที่ต่ำกว่าจำนวนที่ตั้งเตือนไว้</Nothing>
          ) : (
            low.slice(0, 5).map((product) => (
              <Link
                key={product.id}
                href={`/products/${product.id}`}
                className={ROW}
              >
                <span className="min-w-0">
                  <span className="block truncate font-semibold">
                    {product.name}
                  </span>
                  <span className="font-mono text-[13px] text-muted-foreground">
                    {product.code}
                  </span>
                </span>
                <span className="text-right whitespace-nowrap">
                  <strong>เหลือ {formatPieces(product.qty, product)}</strong>
                  <span className="block text-[13px] text-muted-foreground">
                    เตือนที่ {product.lowStockAt.toLocaleString("th-TH")} ชิ้น
                  </span>
                </span>
              </Link>
            ))
          )}
        </Panel>

        <Panel
          title={`หมดอายุใน ${EXPIRY_WARNING_DAYS} วัน`}
          icon={<CalendarClockIcon className="size-5" aria-hidden="true" />}
          more={{ href: "/products?status=expiry", label: "ดูทั้งหมด" }}
        >
          {expiring.length === 0 ? (
            <Nothing>ไม่มีสินค้าที่ใกล้หมดอายุ</Nothing>
          ) : (
            expiring.map((row) => (
              <Link
                key={`${row.productId}-${row.expiry}`}
                href={`/products/${row.productId}`}
                className={ROW}
              >
                <span className="min-w-0">
                  <span className="block truncate font-semibold">
                    {row.name}
                  </span>
                  <span className="font-mono text-[13px] text-muted-foreground">
                    {row.code}
                  </span>
                </span>
                <span className="flex flex-col items-end whitespace-nowrap">
                  <strong>{formatDateCe(row.expiry)}</strong>
                  {row.expired ? (
                    <ExpiredBadge />
                  ) : (
                    <span className="text-[13px] text-muted-foreground">
                      {formatPieces(row.qty, row)}
                    </span>
                  )}
                </span>
              </Link>
            ))
          )}
        </Panel>
      </div>

      <div className="mt-4">
        <Panel
          title="รายการล่าสุด"
          more={{ href: "/history", label: "ดูประวัติ" }}
        >
          {documents.length === 0 ? (
            <Nothing>ยังไม่มีการรับเข้าหรือเบิกออก</Nothing>
          ) : (
            documents.map((document) => (
              <Link
                key={document.docNo}
                href={`/history/${document.docNo}`}
                className={ROW}
              >
                <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                  <KindBadge kind={document.kind} />
                  <span className="font-mono text-[14px] font-semibold">
                    {document.docNo}
                  </span>
                  <span className="text-[14px] text-muted-foreground">
                    {formatDateTime(document.at)} · {document.by}
                    {document.party ? ` · ${document.party}` : ""}
                  </span>
                </span>
                <span className="text-right whitespace-nowrap">
                  <strong className="tabular-nums">
                    {document.pieces.toLocaleString("th-TH")} ชิ้น
                  </strong>
                  <span className="block text-[13px] text-muted-foreground">
                    {document.products} สินค้า
                  </span>
                </span>
              </Link>
            ))
          )}
        </Panel>
      </div>
    </>
  );
}
