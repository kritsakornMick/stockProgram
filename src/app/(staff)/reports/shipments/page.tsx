import { SearchIcon, TruckIcon } from "lucide-react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";

import { DataTable } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { ExportButton } from "@/components/export-button";
import { NativeSelect } from "@/components/form-controls";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { listCustomerOptions } from "@/features/customers/queries";
import { SHIPMENT_COLUMNS } from "@/features/shipments/components/shipment-columns";
import {
  SHIPMENT_REPORT_PAGE,
  loadShipmentList,
} from "@/features/shipments/queries";
import {
  SHIPMENT_STATUSES,
  SHIPMENT_STATUS_LABELS,
  isShipmentStatus,
} from "@/features/shipments/status";
import { PresetLinks } from "@/features/stock/components/preset-links";
import { CARRIERS } from "@/lib/carriers";
import { daysBetween, resolvePreset } from "@/lib/report-dates";
import {
  dateParam,
  textParam,
  uuidParam,
  type RawParams,
} from "@/lib/search-params";

export const metadata: Metadata = {
  title: "รายการส่งของออก · Pinnacle Express",
};

function filtersOf(params: RawParams) {
  const defaults = resolvePreset("this-month");
  const status = textParam(params.status, 20);
  return {
    from: dateParam(params.from, defaults.from),
    to: dateParam(params.to, defaults.to),
    customerId: uuidParam(params.customer),
    status: isShipmentStatus(status) ? status : null,
    carrier: textParam(params.carrier, 60),
  };
}

async function Controls({ params }: { params: RawParams }) {
  await connection();
  const filters = filtersOf(params);
  const customers = await listCustomerOptions({ activeOnly: false });
  const keep: Record<string, string> = {};
  if (filters.customerId) keep.customer = filters.customerId;
  if (filters.status) keep.status = filters.status;
  if (filters.carrier) keep.carrier = filters.carrier;
  return (
    <div className="mb-4 flex flex-col gap-4">
      <PresetLinks
        basePath="/reports/shipments"
        params={keep}
        from={filters.from}
        to={filters.to}
        now={new Date()}
      />
      <form
        method="get"
        action="/reports/shipments"
        className="grid gap-3 rounded-xl border border-border bg-card p-4 md:grid-cols-3 lg:grid-cols-[1fr_1fr_1fr_1fr_1fr_auto] lg:items-end"
      >
        <label className="flex flex-col gap-1.5 text-base font-semibold">
          ตั้งแต่วันที่
          <Input name="from" type="date" defaultValue={filters.from} />
        </label>
        <label className="flex flex-col gap-1.5 text-base font-semibold">
          ถึงวันที่
          <Input name="to" type="date" defaultValue={filters.to} />
        </label>
        <label className="flex flex-col gap-1.5 text-base font-semibold">
          เจ้าของสินค้า
          <NativeSelect name="customer" defaultValue={filters.customerId}>
            <option value="">ทั้งหมด</option>
            {customers.map((customer) => (
              <option key={customer.id} value={customer.id}>
                {customer.code}
              </option>
            ))}
          </NativeSelect>
        </label>
        <label className="flex flex-col gap-1.5 text-base font-semibold">
          สถานะ
          <NativeSelect name="status" defaultValue={filters.status ?? ""}>
            <option value="">ทั้งหมด</option>
            {SHIPMENT_STATUSES.map((status) => (
              <option key={status} value={status}>
                {SHIPMENT_STATUS_LABELS[status]}
              </option>
            ))}
          </NativeSelect>
        </label>
        <label className="flex flex-col gap-1.5 text-base font-semibold">
          ขนส่ง
          <NativeSelect name="carrier" defaultValue={filters.carrier}>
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
        <Button type="submit" variant="secondary">
          <SearchIcon aria-hidden="true" />
          แสดง
        </Button>
      </form>
    </div>
  );
}

async function Results({ params }: { params: RawParams }) {
  await connection();
  const filters = filtersOf(params);
  const range = daysBetween(filters.from, filters.to);
  if (range === null || range < 0 || range > 365) {
    return (
      <EmptyState
        icon={TruckIcon}
        title="ช่วงวันที่ไม่ถูกต้อง (ต้องไม่เกิน 366 วัน และวันเริ่มต้องไม่เกินวันสิ้นสุด)"
      />
    );
  }
  const page = await loadShipmentList(
    {
      customerId: filters.customerId || null,
      status: filters.status,
      carrier: filters.carrier || null,
      q: null,
      from: filters.from,
      to: filters.to,
      cursor: null,
    },
    SHIPMENT_REPORT_PAGE,
  );
  if (!page) {
    return (
      <EmptyState
        icon={TruckIcon}
        title="โหลดรายงานไม่สำเร็จ กรุณาลองใหม่อีกครั้ง"
      />
    );
  }
  if (page.rows.length === 0) {
    return (
      <EmptyState icon={TruckIcon} title="ไม่มีรายการส่งของออกในช่วงที่เลือก" />
    );
  }
  const query = new URLSearchParams({ from: filters.from, to: filters.to });
  if (filters.customerId) query.set("customer", filters.customerId);
  if (filters.status) query.set("status", filters.status);
  if (filters.carrier) query.set("carrier", filters.carrier);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-base text-muted-foreground">
          {page.nextCursor
            ? `แสดง ${SHIPMENT_REPORT_PAGE.toLocaleString("th-TH")} รายการแรก ส่งออก Excel เพื่อดูทั้งหมด`
            : `${page.rows.length.toLocaleString("th-TH")} รายการ`}
        </p>
        <ExportButton href={`/api/reports/shipments?${query}`} />
      </div>
      <DataTable
        caption="รายงานรายการส่งของออก"
        columns={SHIPMENT_COLUMNS}
        rows={page.rows}
        getRowKey={(row) => row.issueId}
      />
    </div>
  );
}

async function ControlsFromParams({
  searchParams,
}: {
  searchParams: PageProps<"/reports/shipments">["searchParams"];
}) {
  return <Controls params={await searchParams} />;
}

async function ResultsFromParams({
  searchParams,
}: {
  searchParams: PageProps<"/reports/shipments">["searchParams"];
}) {
  return <Results params={await searchParams} />;
}

export default function ShipmentsReportPage(
  props: PageProps<"/reports/shipments">,
) {
  return (
    <>
      <PageHeader
        title="รายการส่งของออก"
        backHref="/reports"
        backLabel="รายงาน"
      />
      <Suspense fallback={<Skeleton className="mb-4 h-56 w-full" />}>
        <ControlsFromParams searchParams={props.searchParams} />
      </Suspense>
      <Suspense fallback={<Skeleton className="h-64 w-full" />}>
        <ResultsFromParams searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}
