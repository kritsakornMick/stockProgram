import { InboxIcon, PlusIcon, SearchIcon } from "lucide-react";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Suspense } from "react";

import { DataTable, type Column } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { NativeSelect } from "@/components/form-controls";
import { LinkButton } from "@/components/link-button";
import { LiveRefresh } from "@/components/live-refresh";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { listCustomerOptions } from "@/features/customers/queries";
import { listWarehouseOptions } from "@/features/stock/queries";
import { createGuardedClient } from "@/lib/auth";
import { decodeCursor, descCursorFilter, encodeCursor } from "@/lib/cursor";
import { formatDate } from "@/lib/dates";
import { getFeatures } from "@/lib/features.server";
import { logger } from "@/lib/logger";
import {
  oneOf,
  textParam,
  uuidParam,
  type RawParams,
} from "@/lib/search-params";

export const metadata: Metadata = { title: "รับสินค้า · Pinnacle Express" };

const PAGE_SIZE = 25;

type ReceiptRow = {
  id: string;
  receipt_no: string;
  supplier_invoice_no: string | null;
  activity_ref: string | null;
  received_date: string;
  status: "open" | "closed";
  created_at: string;
  customers: { code: string } | null;
  warehouses: { code: string } | null;
};

const COLUMNS: Column<ReceiptRow>[] = [
  {
    key: "no",
    header: "เลขที่ใบรับ",
    cell: (row) => (
      <LinkButton href={`/receiving/${row.id}`} variant="secondary" size="sm">
        {row.receipt_no}
      </LinkButton>
    ),
  },
  {
    key: "customer",
    header: "เจ้าของสินค้า",
    cell: (row) => row.customers?.code ?? "-",
    mono: true,
  },
  {
    key: "warehouse",
    header: "คลัง",
    cell: (row) => row.warehouses?.code ?? "-",
    mono: true,
  },
  {
    key: "invoice",
    header: "Invoice เจ้าของสินค้า",
    cell: (row) => row.supplier_invoice_no ?? "-",
    mono: true,
  },
  {
    key: "activity",
    header: "กิจกรรม",
    cell: (row) => row.activity_ref ?? "-",
  },
  {
    key: "date",
    header: "วันที่รับ",
    cell: (row) => formatDate(row.received_date),
  },
  {
    key: "status",
    header: "สถานะ",
    cell: (row) => (
      <StatusBadge
        status={row.status === "open" ? "receipt.open" : "receipt.closed"}
      />
    ),
  },
];

const SELECT =
  "id, receipt_no, supplier_invoice_no, activity_ref, received_date, status, created_at, customers(code), warehouses(code)";

async function ReceiptList({ params }: { params: RawParams }) {
  const customerId = uuidParam(params.customer);
  const warehouseId = uuidParam(params.warehouse);
  const status = oneOf(params.status, ["", "open", "closed"] as const, "");
  const invoice = textParam(params.invoice);
  const activity = textParam(params.activity);
  const cursor = decodeCursor(textParam(params.after, 300));

  const supabase = await createGuardedClient(["admin", "staff"]);
  let query = supabase
    .from("inbound_receipts")
    .select(SELECT)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(PAGE_SIZE + 1);
  if (customerId) query = query.eq("customer_id", customerId);
  if (warehouseId) query = query.eq("warehouse_id", warehouseId);
  if (status) query = query.eq("status", status);
  if (invoice) query = query.ilike("supplier_invoice_no", `%${invoice}%`);
  if (activity) query = query.ilike("activity_ref", `%${activity}%`);
  if (cursor) query = query.or(descCursorFilter("created_at", cursor));

  const { data, error } = await query;
  if (error) {
    logger.error("receiving.list_failed", error);
    return (
      <EmptyState
        icon={InboxIcon}
        title="โหลดรายการใบรับสินค้าไม่สำเร็จ กรุณาลองใหม่อีกครั้ง"
      />
    );
  }

  const hasMore = data.length > PAGE_SIZE;
  const rows = data.slice(0, PAGE_SIZE) as unknown as ReceiptRow[];
  const last = rows.at(-1);
  const base = new URLSearchParams();
  if (customerId) base.set("customer", customerId);
  if (warehouseId) base.set("warehouse", warehouseId);
  if (status) base.set("status", status);
  if (invoice) base.set("invoice", invoice);
  if (activity) base.set("activity", activity);
  const next = new URLSearchParams(base);
  if (hasMore && last) {
    next.set("after", encodeCursor({ t: last.created_at, id: last.id }));
  }

  if (rows.length === 0) {
    return (
      <EmptyState
        icon={InboxIcon}
        title={
          cursor || base.size > 0
            ? "ไม่พบใบรับสินค้าตามเงื่อนไขที่เลือก"
            : "ยังไม่มีใบรับสินค้า"
        }
        action={
          <LinkButton href="/receiving/new">
            <PlusIcon aria-hidden="true" />
            สร้างใบรับสินค้า
          </LinkButton>
        }
      />
    );
  }

  // Open receipts first on the first page, so unfinished work is the first thing staff see.
  const ordered = cursor
    ? rows
    : [...rows].sort(
        (a, b) => Number(b.status === "open") - Number(a.status === "open"),
      );

  return (
    <div className="flex flex-col gap-4">
      <DataTable
        caption="รายการใบรับสินค้า"
        columns={COLUMNS}
        rows={ordered}
        getRowKey={(row) => row.id}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        {cursor ? (
          <LinkButton
            href={`/receiving?${base}`}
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
            href={`/receiving?${next}`}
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

async function Filters({ params }: { params: RawParams }) {
  const [customers, warehouses] = await Promise.all([
    listCustomerOptions({ activeOnly: false }),
    listWarehouseOptions(),
  ]);
  return (
    <form
      method="get"
      action="/receiving"
      className="mb-4 grid gap-3 rounded-xl border border-border bg-card p-4 md:grid-cols-3 lg:grid-cols-[1fr_1fr_1fr_1fr_1fr_auto] lg:items-end"
    >
      <label className="flex flex-col gap-1.5 text-base font-semibold">
        เจ้าของสินค้า
        <NativeSelect name="customer" defaultValue={uuidParam(params.customer)}>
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
        <NativeSelect
          name="warehouse"
          defaultValue={uuidParam(params.warehouse)}
        >
          <option value="">ทั้งหมด</option>
          {warehouses.map((warehouse) => (
            <option key={warehouse.id} value={warehouse.id}>
              {warehouse.code}
            </option>
          ))}
        </NativeSelect>
      </label>
      <label className="flex flex-col gap-1.5 text-base font-semibold">
        สถานะ
        <NativeSelect
          name="status"
          defaultValue={oneOf(
            params.status,
            ["", "open", "closed"] as const,
            "",
          )}
        >
          <option value="">ทั้งหมด</option>
          <option value="open">เปิดอยู่</option>
          <option value="closed">ปิดแล้ว</option>
        </NativeSelect>
      </label>
      <label className="flex flex-col gap-1.5 text-base font-semibold">
        เลขที่ Invoice
        <Input
          name="invoice"
          defaultValue={textParam(params.invoice)}
          autoComplete="off"
        />
      </label>
      <label className="flex flex-col gap-1.5 text-base font-semibold">
        กิจกรรม
        <Input
          name="activity"
          defaultValue={textParam(params.activity)}
          autoComplete="off"
        />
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
  searchParams: PageProps<"/receiving">["searchParams"];
}) {
  return <Filters params={await searchParams} />;
}

async function ListFromParams({
  searchParams,
}: {
  searchParams: PageProps<"/receiving">["searchParams"];
}) {
  return <ReceiptList params={await searchParams} />;
}

async function InvoiceGate({ children }: { children: ReactNode }) {
  const features = await getFeatures();
  if (features.invoiceReceiving) return children;
  return (
    <EmptyState
      icon={InboxIcon}
      title="การรับสินค้าตาม Invoice ปิดใช้งานอยู่ ใช้ “รับสินค้า” แบบด่วนแทน"
      action={<LinkButton href="/receiving/quick">ไปหน้ารับสินค้า</LinkButton>}
    />
  );
}

export default function ReceivingPage(props: PageProps<"/receiving">) {
  return (
    <Suspense fallback={<Skeleton className="h-64 w-full" />}>
      <InvoiceGate>
        <ReceivingContent searchParams={props.searchParams} />
      </InvoiceGate>
    </Suspense>
  );
}

function ReceivingContent(props: {
  searchParams: PageProps<"/receiving">["searchParams"];
}) {
  return (
    <>
      <PageHeader
        title="รับสินค้า"
        description="ใบรับสินค้าเข้าคลังตาม Invoice ของเจ้าของสินค้า"
        actions={
          <LinkButton href="/receiving/new">
            <PlusIcon aria-hidden="true" />
            สร้างใบรับสินค้า
          </LinkButton>
        }
      />
      <LiveRefresh
        liveKey="receiving-list"
        subscriptions={[{ table: "inbound_receipts" }]}
        className="mb-3"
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
