import { ClipboardCheckIcon, PlusIcon, SearchIcon } from "lucide-react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";

import { DataTable, type Column } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { NativeSelect } from "@/components/form-controls";
import { HubTabs, STOCK_HUB_TABS } from "@/components/hub-tabs";
import { LinkButton } from "@/components/link-button";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  isCountStatus,
  COUNT_STATUS_OPTIONS,
  scopeLabel,
} from "@/features/counts/labels";
import { loadCountList } from "@/features/counts/queries";
import type { CountListRow } from "@/features/counts/types";
import { listWarehouseOptions } from "@/features/stock/queries";
import { formatDateTime } from "@/lib/dates";
import { textParam, uuidParam, type RawParams } from "@/lib/search-params";

export const metadata: Metadata = { title: "นับสต็อก · Pinnacle Express" };

const COLUMNS: Column<CountListRow>[] = [
  {
    key: "no",
    header: "เลขที่ใบนับ",
    cell: (row) => (
      <LinkButton href={`/counts/${row.id}`} variant="secondary" size="sm">
        {row.countNo}
      </LinkButton>
    ),
  },
  {
    key: "warehouse",
    header: "คลัง",
    cell: (row) => row.warehouseCode,
    mono: true,
  },
  { key: "scope", header: "ขอบเขต", cell: (row) => scopeLabel(row.scope) },
  {
    key: "blind",
    header: "วิธีนับ",
    cell: (row) => (row.blind ? "ปิดยอด" : "เห็นยอด"),
  },
  {
    key: "status",
    header: "สถานะ",
    cell: (row) => <StatusBadge status={`count.${row.status}`} />,
  },
  {
    key: "created",
    header: "เริ่มเมื่อ",
    cell: (row) => (
      <span className="flex flex-col items-end md:items-start">
        <span>{formatDateTime(row.createdAt)}</span>
        <span className="text-[13px] text-muted-foreground">
          {row.createdByName}
        </span>
      </span>
    ),
  },
  {
    key: "approved",
    header: "อนุมัติเมื่อ",
    cell: (row) => formatDateTime(row.approvedAt),
  },
];

async function CountList({ params }: { params: RawParams }) {
  await connection();
  const statusText = textParam(params.status, 20);
  const status = isCountStatus(statusText) ? statusText : "";
  const warehouseId = uuidParam(params.warehouse);
  const [{ rows, failed }, warehouses] = await Promise.all([
    loadCountList({ status, warehouseId }),
    listWarehouseOptions(),
  ]);

  return (
    <div className="flex flex-col gap-4">
      <form
        method="get"
        action="/counts"
        className="flex flex-wrap items-end gap-3"
      >
        <label className="flex flex-col gap-1.5 text-base font-semibold">
          สถานะ
          <NativeSelect name="status" defaultValue={status} className="w-44">
            {COUNT_STATUS_OPTIONS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </NativeSelect>
        </label>
        <label className="flex flex-col gap-1.5 text-base font-semibold">
          คลัง
          <NativeSelect
            name="warehouse"
            defaultValue={warehouseId}
            className="w-44"
          >
            <option value="">ทั้งหมด</option>
            {warehouses.map((warehouse) => (
              <option key={warehouse.id} value={warehouse.id}>
                {warehouse.code}
              </option>
            ))}
          </NativeSelect>
        </label>
        <Button type="submit" variant="secondary">
          <SearchIcon aria-hidden="true" />
          ค้นหา
        </Button>
      </form>
      {failed ? (
        <EmptyState
          icon={ClipboardCheckIcon}
          title="โหลดรายการใบนับไม่สำเร็จ กรุณาลองใหม่อีกครั้ง"
        />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={ClipboardCheckIcon}
          title={
            status || warehouseId
              ? "ไม่พบใบนับตามเงื่อนไขที่เลือก"
              : "ยังไม่มีใบนับสต็อก"
          }
          action={
            <LinkButton href="/counts/new">
              <PlusIcon aria-hidden="true" />
              นับสต็อกใหม่
            </LinkButton>
          }
        />
      ) : (
        <DataTable
          caption="ใบนับสต็อก"
          columns={COLUMNS}
          rows={rows}
          getRowKey={(row) => row.id}
        />
      )}
    </div>
  );
}

async function CountListFromParams({
  searchParams,
}: {
  searchParams: PageProps<"/counts">["searchParams"];
}) {
  return <CountList params={await searchParams} />;
}

export default function CountsPage(props: PageProps<"/counts">) {
  return (
    <>
      <PageHeader
        title="นับสต็อก"
        actions={
          <LinkButton href="/counts/new" data-testid="count-new">
            <PlusIcon aria-hidden="true" />
            นับสต็อกใหม่
          </LinkButton>
        }
      />
      <HubTabs tabs={STOCK_HUB_TABS} active="counts" label="หมวดสต็อก" />
      <Suspense fallback={<Skeleton className="h-64 w-full" />}>
        <CountListFromParams searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}
