import { PlusIcon, SearchIcon, TruckIcon } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";

import { DataTable, type Column } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { NativeSelect } from "@/components/form-controls";
import { LinkButton } from "@/components/link-button";
import { LiveRefresh } from "@/components/live-refresh";
import { HubTabs, SALES_HUB_TABS } from "@/components/hub-tabs";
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
import { logger } from "@/lib/logger";
import {
  oneOf,
  textParam,
  uuidParam,
  type RawParams,
} from "@/lib/search-params";

export const metadata: Metadata = { title: "เบิก/ส่งออก · Pinnacle Express" };

const PAGE_SIZE = 25;

type IssueRow = {
  id: string;
  issue_no: string;
  delivery_doc_no: string | null;
  activity_ref: string | null;
  ship_to: string | null;
  delivered_date: string | null;
  status: "open" | "closed";
  created_at: string;
  customers: { code: string } | null;
  warehouses: { code: string } | null;
};

const COLUMNS: Column<IssueRow>[] = [
  {
    key: "no",
    header: "เลขที่ใบเบิก",
    cell: (row) => (
      <LinkButton href={`/issues/${row.id}`} variant="secondary" size="sm">
        {row.issue_no}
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
    key: "doc",
    header: "Delivery Doc",
    cell: (row) => row.delivery_doc_no ?? "-",
    mono: true,
  },
  {
    key: "activity",
    header: "กิจกรรม",
    cell: (row) => row.activity_ref ?? "-",
  },
  { key: "ship", header: "ปลายทาง", cell: (row) => row.ship_to ?? "-" },
  {
    key: "date",
    header: "วันที่ส่ง",
    cell: (row) => formatDate(row.delivered_date),
  },
  {
    key: "status",
    header: "สถานะ",
    cell: (row) => (
      <StatusBadge
        status={row.status === "open" ? "issue.open" : "issue.closed"}
      />
    ),
  },
];

async function IssueList({ params }: { params: RawParams }) {
  const customerId = uuidParam(params.customer);
  const warehouseId = uuidParam(params.warehouse);
  const status = oneOf(params.status, ["", "open", "closed"] as const, "");
  const doc = textParam(params.doc);
  const activity = textParam(params.activity);
  const cursor = decodeCursor(textParam(params.after, 300));

  const supabase = await createGuardedClient(["admin", "staff"]);
  let query = supabase
    .from("outbound_issues")
    .select(
      "id, issue_no, delivery_doc_no, activity_ref, ship_to, delivered_date, status, created_at, customers(code), warehouses(code)",
    )
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(PAGE_SIZE + 1);
  if (customerId) query = query.eq("customer_id", customerId);
  if (warehouseId) query = query.eq("warehouse_id", warehouseId);
  if (status) query = query.eq("status", status);
  if (doc) query = query.ilike("delivery_doc_no", `%${doc}%`);
  if (activity) query = query.ilike("activity_ref", `%${activity}%`);
  if (cursor) query = query.or(descCursorFilter("created_at", cursor));

  const { data, error } = await query;
  if (error) {
    logger.error("issues.list_failed", error);
    return (
      <EmptyState
        icon={TruckIcon}
        title="โหลดรายการใบเบิกไม่สำเร็จ กรุณาลองใหม่อีกครั้ง"
      />
    );
  }

  const hasMore = data.length > PAGE_SIZE;
  const rows = data.slice(0, PAGE_SIZE) as unknown as IssueRow[];
  const last = rows.at(-1);
  const base = new URLSearchParams();
  if (customerId) base.set("customer", customerId);
  if (warehouseId) base.set("warehouse", warehouseId);
  if (status) base.set("status", status);
  if (doc) base.set("doc", doc);
  if (activity) base.set("activity", activity);
  const next = new URLSearchParams(base);
  if (hasMore && last)
    next.set("after", encodeCursor({ t: last.created_at, id: last.id }));

  if (rows.length === 0) {
    return (
      <EmptyState
        icon={TruckIcon}
        title={
          cursor || base.size > 0
            ? "ไม่พบใบเบิกตามเงื่อนไขที่เลือก"
            : "ยังไม่มีใบเบิก"
        }
        action={
          <LinkButton href="/issues/new">
            <PlusIcon aria-hidden="true" />
            สร้างใบเบิก
          </LinkButton>
        }
      />
    );
  }

  const ordered = cursor
    ? rows
    : [...rows].sort(
        (a, b) => Number(b.status === "open") - Number(a.status === "open"),
      );

  return (
    <div className="flex flex-col gap-4">
      <DataTable
        caption="รายการใบเบิก"
        columns={COLUMNS}
        rows={ordered}
        getRowKey={(row) => row.id}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        {cursor ? (
          <LinkButton
            href={`/issues?${base}`}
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
            href={`/issues?${next}`}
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
      action="/issues"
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
        Delivery Doc
        <Input
          name="doc"
          defaultValue={textParam(params.doc)}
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
  searchParams: PageProps<"/issues">["searchParams"];
}) {
  return <Filters params={await searchParams} />;
}

async function ListFromParams({
  searchParams,
}: {
  searchParams: PageProps<"/issues">["searchParams"];
}) {
  return <IssueList params={await searchParams} />;
}

export default function IssuesPage(props: PageProps<"/issues">) {
  return (
    <>
      <PageHeader
        title="เบิก/ส่งออก"
        actions={
          <LinkButton href="/issues/new">
            <PlusIcon aria-hidden="true" />
            สร้างใบเบิก
          </LinkButton>
        }
      />
      <HubTabs tabs={SALES_HUB_TABS} active="issues" label="เบิก/ขาย" />
      <LiveRefresh
        liveKey="issues-list"
        subscriptions={[{ table: "outbound_issues" }]}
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
