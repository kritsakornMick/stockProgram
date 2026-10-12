import {
  PackageIcon,
  PlusIcon,
  PrinterIcon,
  SearchIcon,
  UploadIcon,
} from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";

import { DataTable, type Column } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { NativeSelect } from "@/components/form-controls";
import { HubTabs, SALES_HUB_TABS } from "@/components/hub-tabs";
import { LinkButton } from "@/components/link-button";
import { LiveRefresh } from "@/components/live-refresh";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { listCustomerOptions } from "@/features/customers/queries";
import { loadOrderList, isOrderStatus } from "@/features/orders/queries";
import type { OrderListRow } from "@/features/orders/types";
import { listWarehouseOptions } from "@/features/stock/queries";
import { carrierLabel } from "@/lib/carriers";
import { formatDateTime } from "@/lib/dates";
import { isOverdue, slaText } from "@/lib/order-sla";
import {
  dateParam,
  textParam,
  uuidParam,
  type RawParams,
} from "@/lib/search-params";
import type { StatusKey } from "@/lib/status";

export const metadata: Metadata = { title: "ออเดอร์ · Pinnacle Express" };

const STATUS_OPTIONS = [
  ["", "ทั้งหมด"],
  ["pending", "รอดำเนินการ"],
  ["picking", "กำลังหยิบ"],
  ["packed", "แพ็กแล้ว"],
  ["shipped", "ส่งแล้ว"],
  ["cancelled", "ยกเลิก"],
] as const;

function filterFrom(params: RawParams) {
  const status = textParam(params.status, 20);
  return {
    status: isOrderStatus(status) ? status : ("" as const),
    customerId: uuidParam(params.customer),
    warehouseId: uuidParam(params.warehouse),
    from: dateParam(params.from, ""),
    to: dateParam(params.to, ""),
    overdueOnly: textParam(params.overdue, 2) === "1",
    q: textParam(params.q, 100),
    after: textParam(params.after, 600),
  };
}

function OrderStatus({ row, now }: { row: OrderListRow; now: Date }) {
  const overdue = isOverdue(row.status, row.slaDueAt, now);
  return (
    <span className="flex flex-wrap items-center justify-end gap-1">
      <StatusBadge status={`order.${row.status}` as StatusKey} />
      {overdue ? <StatusBadge status="overdue" /> : null}
      {row.returnedQty > 0 ? (
        <span className="rounded-sm border border-border bg-muted px-2 py-0.5 text-[13px] font-semibold">
          มีรับคืน {row.returnedQty.toLocaleString("th-TH")}
        </span>
      ) : null}
    </span>
  );
}

function columnsFor(now: Date): Column<OrderListRow>[] {
  return [
    {
      key: "no",
      header: "เลขที่ออเดอร์",
      cell: (row) => (
        <LinkButton href={`/orders/${row.id}`} variant="secondary" size="sm">
          {row.orderNo}
        </LinkButton>
      ),
    },
    {
      key: "customer",
      header: "ร้าน",
      cell: (row) => row.customerCode,
      mono: true,
    },
    { key: "recipient", header: "ผู้รับ", cell: (row) => row.recipientName },
    {
      key: "units",
      header: "หยิบแล้ว / ทั้งหมด",
      cell: (row) =>
        `${row.pickedUnits.toLocaleString("th-TH")} / ${row.units.toLocaleString("th-TH")}`,
      align: "right",
    },
    {
      key: "status",
      header: "สถานะ",
      cell: (row) => <OrderStatus row={row} now={now} />,
    },
    {
      key: "due",
      header: "กำหนดส่ง",
      cell: (row) => (
        <span className="flex flex-col items-end md:items-start">
          <span>{formatDateTime(row.slaDueAt)}</span>
          <span className="text-[13px] text-muted-foreground">
            {slaText(row.status, row.slaDueAt, now) ?? ""}
          </span>
        </span>
      ),
    },
    {
      key: "carrier",
      header: "ขนส่ง / เลขพัสดุ",
      cell: (row) =>
        row.carrier ? (
          <span className="flex flex-col items-end md:items-start">
            <span>{carrierLabel(row.carrier, row.carrierOther)}</span>
            <span className="font-mono text-[13px]">
              {row.carrierTrackingNo ?? ""}
            </span>
          </span>
        ) : (
          "-"
        ),
    },
  ];
}

async function OrderList({ params }: { params: RawParams }) {
  const filter = filterFrom(params);
  const page = await loadOrderList(filter);
  const now = new Date();

  if (page.failed) {
    return (
      <EmptyState
        icon={PackageIcon}
        title="โหลดรายการออเดอร์ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง"
      />
    );
  }

  const base = new URLSearchParams();
  if (filter.status) base.set("status", filter.status);
  if (filter.customerId) base.set("customer", filter.customerId);
  if (filter.warehouseId) base.set("warehouse", filter.warehouseId);
  if (filter.from) base.set("from", filter.from);
  if (filter.to) base.set("to", filter.to);
  if (filter.overdueOnly) base.set("overdue", "1");
  if (filter.q) base.set("q", filter.q);

  if (page.rows.length === 0) {
    return (
      <EmptyState
        icon={PackageIcon}
        title={
          filter.after || base.size > 0
            ? "ไม่พบออเดอร์ตามเงื่อนไขที่เลือก"
            : "ยังไม่มีออเดอร์"
        }
        action={
          <LinkButton href="/orders/new">
            <PlusIcon aria-hidden="true" />
            ออเดอร์
          </LinkButton>
        }
      />
    );
  }

  const next = new URLSearchParams(base);
  if (page.nextCursor) next.set("after", page.nextCursor);

  return (
    <div className="flex flex-col gap-4">
      <DataTable
        caption="รายการออเดอร์"
        columns={columnsFor(now)}
        rows={page.rows}
        getRowKey={(row) => row.id}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        {filter.after ? (
          <LinkButton
            href={`/orders?${base}`}
            variant="secondary"
            prefetch={false}
          >
            กลับไปหน้าแรกของรายการ
          </LinkButton>
        ) : (
          <span />
        )}
        {page.nextCursor ? (
          <LinkButton
            href={`/orders?${next}`}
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
  const filter = filterFrom(params);
  return (
    <form
      method="get"
      action="/orders"
      className="mb-4 grid gap-3 rounded-xl border border-border bg-card p-4 md:grid-cols-3 lg:grid-cols-4"
      data-testid="order-filters"
    >
      <label className="flex flex-col gap-1.5 text-base font-semibold">
        ค้นหา
        <Input
          name="q"
          defaultValue={filter.q}
          placeholder="เลขที่ออเดอร์ เลขพัสดุ ชื่อผู้รับ"
          autoComplete="off"
        />
      </label>
      <label className="flex flex-col gap-1.5 text-base font-semibold">
        สถานะ
        <NativeSelect name="status" defaultValue={filter.status}>
          {STATUS_OPTIONS.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </NativeSelect>
      </label>
      <label className="flex flex-col gap-1.5 text-base font-semibold">
        ร้าน (เจ้าของสินค้า)
        <NativeSelect name="customer" defaultValue={filter.customerId}>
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
        <NativeSelect name="warehouse" defaultValue={filter.warehouseId}>
          <option value="">ทั้งหมด</option>
          {warehouses.map((warehouse) => (
            <option key={warehouse.id} value={warehouse.id}>
              {warehouse.code}
            </option>
          ))}
        </NativeSelect>
      </label>
      <label className="flex flex-col gap-1.5 text-base font-semibold">
        สร้างตั้งแต่วันที่
        <Input type="date" name="from" defaultValue={filter.from} />
      </label>
      <label className="flex flex-col gap-1.5 text-base font-semibold">
        ถึงวันที่
        <Input type="date" name="to" defaultValue={filter.to} />
      </label>
      <label className="flex min-h-11 items-center gap-2 self-end text-base font-semibold">
        <input
          type="checkbox"
          name="overdue"
          value="1"
          defaultChecked={filter.overdueOnly}
          className="size-5 accent-primary"
        />
        เฉพาะที่เกินกำหนด
      </label>
      <Button type="submit" variant="secondary" className="self-end">
        <SearchIcon aria-hidden="true" />
        ค้นหา
      </Button>
    </form>
  );
}

async function FiltersFromParams({
  searchParams,
}: {
  searchParams: PageProps<"/orders">["searchParams"];
}) {
  return <Filters params={await searchParams} />;
}

async function ListFromParams({
  searchParams,
}: {
  searchParams: PageProps<"/orders">["searchParams"];
}) {
  return <OrderList params={await searchParams} />;
}

export default function OrdersPage(props: PageProps<"/orders">) {
  return (
    <>
      <PageHeader
        title="เบิก/ขาย"
        actions={
          <>
            <LinkButton
              href="/orders/print/pick-list?pending=1"
              variant="secondary"
              prefetch={false}
            >
              <PrinterIcon aria-hidden="true" />
              พิมพ์ใบหยิบ (ออเดอร์ที่รอหยิบ)
            </LinkButton>
            <LinkButton href="/orders/import" variant="secondary">
              <UploadIcon aria-hidden="true" />
              นำเข้าไฟล์ออเดอร์
            </LinkButton>
            <LinkButton href="/orders/new" data-testid="new-order">
              <PlusIcon aria-hidden="true" />
              ออเดอร์
            </LinkButton>
          </>
        }
      />
      <HubTabs tabs={SALES_HUB_TABS} active="orders" label="เบิก/ขาย" />
      <LiveRefresh
        liveKey="orders-list"
        subscriptions={[{ table: "orders" }]}
        className="mb-3"
      />
      <Suspense fallback={<Skeleton className="mb-4 h-40 w-full" />}>
        <FiltersFromParams searchParams={props.searchParams} />
      </Suspense>
      <Suspense fallback={<Skeleton className="h-64 w-full" />}>
        <ListFromParams searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}
