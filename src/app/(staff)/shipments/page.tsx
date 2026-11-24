import {
  PlusIcon,
  PrinterIcon,
  ScanLineIcon,
  SearchIcon,
  TruckIcon,
  UploadIcon,
} from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";

import { DataTable } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { NativeSelect } from "@/components/form-controls";
import { LinkButton } from "@/components/link-button";
import { LiveRefresh } from "@/components/live-refresh";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { listCustomerOptions } from "@/features/customers/queries";
import {
  SHIPMENT_COLUMNS,
  SLIP_FORM_ID,
} from "@/features/shipments/components/shipment-columns";
import { loadShipmentList } from "@/features/shipments/queries";
import {
  SHIPMENT_STATUSES,
  SHIPMENT_STATUS_LABELS,
  isShipmentStatus,
} from "@/features/shipments/status";
import { CARRIERS } from "@/lib/carriers";
import {
  dateParam,
  textParam,
  uuidParam,
  type RawParams,
} from "@/lib/search-params";

export const metadata: Metadata = { title: "ส่งของออก · Pinnacle Express" };

function filterFrom(params: RawParams) {
  const status = textParam(params.status, 20);
  return {
    status: isShipmentStatus(status) ? status : null,
    customerId: uuidParam(params.customer) || null,
    carrier: textParam(params.carrier, 60) || null,
    q: textParam(params.q, 100) || null,
    from: dateParam(params.from, "") || null,
    to: dateParam(params.to, "") || null,
    cursor: textParam(params.after, 600) || null,
  };
}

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
  if (filter.from) base.set("from", filter.from);
  if (filter.to) base.set("to", filter.to);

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

  const pendingSlips = new URLSearchParams({ scope: "pending" });
  if (filter.customerId) pendingSlips.set("customer", filter.customerId);
  if (filter.from) pendingSlips.set("from", filter.from);
  if (filter.to) pendingSlips.set("to", filter.to);

  return (
    <div className="flex flex-col gap-4">
      <form
        id={SLIP_FORM_ID}
        method="get"
        action="/shipments/slips"
        className="flex flex-wrap items-center gap-2"
        data-testid="slip-form"
      >
        <Button type="submit" variant="secondary">
          <PrinterIcon aria-hidden="true" />
          พิมพ์ใบปะหน้าที่เลือก
        </Button>
        <LinkButton
          href={`/shipments/slips?${pendingSlips}`}
          variant="secondary"
          prefetch={false}
          data-testid="slips-all-pending"
        >
          <PrinterIcon aria-hidden="true" />
          พิมพ์ทั้งหมดที่รอส่ง
          {filter.customerId || filter.from || filter.to ? " (ตามตัวกรอง)" : ""}
        </LinkButton>
      </form>
      <DataTable
        caption="รายการส่งของออก"
        columns={SHIPMENT_COLUMNS}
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
      className="mb-4 grid gap-3 rounded-xl border border-border bg-card p-4 md:grid-cols-3 lg:grid-cols-4"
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
      <label className="flex flex-col gap-1.5 text-base font-semibold">
        สร้างตั้งแต่วันที่
        <Input type="date" name="from" defaultValue={filter.from ?? ""} />
      </label>
      <label className="flex flex-col gap-1.5 text-base font-semibold">
        ถึงวันที่
        <Input type="date" name="to" defaultValue={filter.to ?? ""} />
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
            <LinkButton
              href="/shipments/scan"
              variant="secondary"
              data-testid="open-dispatch-scan"
            >
              <ScanLineIcon aria-hidden="true" />
              ยิงส่งมอบขนส่ง
            </LinkButton>
            <LinkButton
              href="/shipments/import-tracking"
              variant="secondary"
              data-testid="open-import-tracking"
            >
              <UploadIcon aria-hidden="true" />
              นำเข้าเลขพัสดุ
            </LinkButton>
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
