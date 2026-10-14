import { PlusIcon, SearchIcon, TruckIcon, UploadIcon } from "lucide-react";
import type { Metadata } from "next";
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
import { loadShipmentList } from "@/features/shipments/queries";
import {
  SHIPMENT_STATUSES,
  SHIPMENT_STATUS_LABELS,
  isShipmentStatus,
  shipmentStatusKey,
} from "@/features/shipments/status";
import type { ShipmentRow } from "@/features/shipments/types";
import { CARRIERS, carrierLabel, carrierTrackingUrl } from "@/lib/carriers";
import { formatDateTime } from "@/lib/dates";
import { textParam, uuidParam, type RawParams } from "@/lib/search-params";

export const metadata: Metadata = { title: "ส่งของออก · Pinnacle Express" };

function filterFrom(params: RawParams) {
  const status = textParam(params.status, 20);
  return {
    status: isShipmentStatus(status) ? status : null,
    customerId: uuidParam(params.customer) || null,
    carrier: textParam(params.carrier, 60) || null,
    q: textParam(params.q, 100) || null,
    cursor: textParam(params.after, 600) || null,
  };
}

function TrackingCell({ row }: { row: ShipmentRow }) {
  if (!row.carrier && !row.carrierTrackingNo) {
    return <span className="text-muted-foreground">ยังไม่ใส่เลขพัสดุ</span>;
  }
  const url = carrierTrackingUrl(row.carrier, row.carrierTrackingNo);
  return (
    <span className="flex flex-col items-end md:items-start">
      <span>{carrierLabel(row.carrier)}</span>
      {row.carrierTrackingNo ? (
        url ? (
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="font-mono text-[13px] text-info hover:underline"
          >
            {row.carrierTrackingNo}
          </a>
        ) : (
          <span className="font-mono text-[13px]">{row.carrierTrackingNo}</span>
        )
      ) : null}
    </span>
  );
}

const COLUMNS: Column<ShipmentRow>[] = [
  {
    key: "no",
    header: "เลขที่",
    cell: (row) => (
      <LinkButton
        href={`/shipments/${row.issueId}`}
        variant="secondary"
        size="sm"
      >
        {row.issueNo}
      </LinkButton>
    ),
  },
  {
    key: "date",
    header: "วันที่สร้าง",
    cell: (row) => formatDateTime(row.createdAt),
  },
  {
    key: "customer",
    header: "เจ้าของสินค้า",
    cell: (row) => row.customerCode,
    mono: true,
  },
  {
    key: "recipient",
    header: "ผู้รับ",
    cell: (row) => (
      <span className="flex flex-col items-end md:items-start">
        <span>{row.recipientName}</span>
        {row.recipientPhone ? (
          <span className="text-[13px] text-muted-foreground">
            {row.recipientPhone}
          </span>
        ) : null}
      </span>
    ),
  },
  {
    key: "items",
    header: "สินค้า",
    cell: (row) => {
      const total = row.items.reduce((sum, item) => sum + item.qtyEa, 0);
      const first = row.items[0];
      return (
        <span className="flex flex-col items-end md:items-start">
          <span>
            {first ? `${first.sku}` : "-"}
            {row.items.length > 1 ? ` +${row.items.length - 1}` : ""}
          </span>
          <span className="text-[13px] text-muted-foreground">
            รวม {total.toLocaleString("th-TH")} ชิ้น
          </span>
        </span>
      );
    },
  },
  {
    key: "tracking",
    header: "ขนส่ง / เลขพัสดุ",
    cell: (row) => <TrackingCell row={row} />,
  },
  {
    key: "status",
    header: "สถานะ",
    cell: (row) => <StatusBadge status={shipmentStatusKey(row.status)} />,
  },
];

async function ShipmentList({ params }: { params: RawParams }) {
  const filter = filterFrom(params);
  const page = await loadShipmentList(filter);

  if (!page) {
    return (
      <EmptyState
        icon={TruckIcon}
        title="โหลดรายการส่งของออกไม่สำเร็จ กรุณาลองใหม่อีกครั้ง"
      />
    );
  }

  const base = new URLSearchParams();
  if (filter.status) base.set("status", filter.status);
  if (filter.customerId) base.set("customer", filter.customerId);
  if (filter.carrier) base.set("carrier", filter.carrier);
  if (filter.q) base.set("q", filter.q);

  if (page.rows.length === 0) {
    return (
      <EmptyState
        icon={TruckIcon}
        title={
          filter.cursor || base.size > 0
            ? "ไม่พบรายการส่งตามเงื่อนไขที่เลือก"
            : "ยังไม่มีรายการส่งของออก"
        }
        action={
          <LinkButton href="/shipments/new">
            <PlusIcon aria-hidden="true" />
            สร้างรายการส่ง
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
        caption="รายการส่งของออก"
        columns={COLUMNS}
        rows={page.rows}
        getRowKey={(row) => row.issueId}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        {filter.cursor ? (
          <LinkButton
            href={base.size > 0 ? `/shipments?${base}` : "/shipments"}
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
            href={`/shipments?${next}`}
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
  const customers = await listCustomerOptions({ activeOnly: false });
  const filter = filterFrom(params);
  return (
    <form
      method="get"
      action="/shipments"
      className="mb-4 grid gap-3 rounded-xl border border-border bg-card p-4 md:grid-cols-3 lg:grid-cols-5"
      data-testid="shipment-filters"
    >
      <label className="flex flex-col gap-1.5 text-base font-semibold">
        ค้นหา
        <Input
          name="q"
          defaultValue={filter.q ?? ""}
          placeholder="เลขที่ เลขพัสดุ ชื่อผู้รับ รหัสสินค้า"
          autoComplete="off"
        />
      </label>
      <label className="flex flex-col gap-1.5 text-base font-semibold">
        สถานะ
        <NativeSelect name="status" defaultValue={filter.status ?? ""}>
          <option value="">ทั้งหมด</option>
          {SHIPMENT_STATUSES.map((status) => (
            <option key={status} value={status}>
              {SHIPMENT_STATUS_LABELS[status]}
            </option>
          ))}
        </NativeSelect>
      </label>
      <label className="flex flex-col gap-1.5 text-base font-semibold">
        เจ้าของสินค้า
        <NativeSelect name="customer" defaultValue={filter.customerId ?? ""}>
          <option value="">ทั้งหมด</option>
          {customers.map((customer) => (
            <option key={customer.id} value={customer.id}>
              {customer.code} · {customer.name}
            </option>
          ))}
        </NativeSelect>
      </label>
      <label className="flex flex-col gap-1.5 text-base font-semibold">
        ขนส่ง
        <NativeSelect name="carrier" defaultValue={filter.carrier ?? ""}>
          <option value="">ทั้งหมด</option>
          {CARRIERS.filter((carrier) => carrier.code !== "OTHER").map(
            (carrier) => (
              <option key={carrier.code} value={carrier.code}>
                {carrier.label}
              </option>
            ),
          )}
        </NativeSelect>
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
  searchParams: PageProps<"/shipments">["searchParams"];
}) {
  return <Filters params={await searchParams} />;
}

async function ListFromParams({
  searchParams,
}: {
  searchParams: PageProps<"/shipments">["searchParams"];
}) {
  return <ShipmentList params={await searchParams} />;
}

export default function ShipmentsPage(props: PageProps<"/shipments">) {
  return (
    <>
      <PageHeader
        title="ส่งของออก"
        actions={
          <>
            <LinkButton href="/shipments/import" variant="secondary">
              <UploadIcon aria-hidden="true" />
              นำเข้าไฟล์รายชื่อ
            </LinkButton>
            <LinkButton href="/shipments/new" data-testid="new-shipment">
              <PlusIcon aria-hidden="true" />
              สร้างรายการส่ง
            </LinkButton>
          </>
        }
      />
      <LiveRefresh
        liveKey="shipments-list"
        subscriptions={[{ table: "outbound_issues" }]}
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
