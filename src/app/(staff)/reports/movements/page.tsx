import { connection } from "next/server";
import { HistoryIcon, SearchIcon } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";

import { EmptyState } from "@/components/empty-state";
import { ExportButton } from "@/components/export-button";
import { NativeSelect } from "@/components/form-controls";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { listCustomerOptions } from "@/features/customers/queries";
import { loadMovementsAction } from "@/features/stock/report-actions";
import { MovementsTable } from "@/features/stock/components/movements-table";
import { PresetLinks } from "@/features/stock/components/preset-links";
import { listWarehouseOptions } from "@/features/stock/queries";
import { movementTypeSchema } from "@/features/stock/schemas";
import { createGuardedClient } from "@/lib/auth";
import { daysBetween, resolvePreset } from "@/lib/report-dates";
import { dateParam, uuidParam, type RawParams } from "@/lib/search-params";

export const metadata: Metadata = {
  title: "การเคลื่อนไหวสต็อก · Pinnacle Express",
};

const TYPE_OPTIONS = [
  ["receive", "รับเข้า"],
  ["issue", "เบิกออก"],
  ["adjust", "ปรับยอด"],
  ["transfer_out", "ย้ายออก"],
  ["transfer_in", "ย้ายเข้า"],
  ["import", "นำเข้ายอดตั้งต้น"],
] as const;

function filtersOf(params: RawParams) {
  const defaults = resolvePreset("this-week");
  const rawTypes = params.type;
  const list = Array.isArray(rawTypes) ? rawTypes : rawTypes ? [rawTypes] : [];
  const types = list.flatMap((value) => {
    const parsed = movementTypeSchema.safeParse(value);
    return parsed.success ? [parsed.data] : [];
  });
  return {
    from: dateParam(params.from, defaults.from),
    to: dateParam(params.to, defaults.to),
    customerId: uuidParam(params.customer),
    warehouseId: uuidParam(params.warehouse),
    actorId: uuidParam(params.actor),
    types,
  };
}

async function Controls({ params }: { params: RawParams }) {
  await connection();
  const filters = filtersOf(params);
  const supabase = await createGuardedClient(["admin", "staff"]);
  const [customers, warehouses, staff] = await Promise.all([
    listCustomerOptions({ activeOnly: false }),
    listWarehouseOptions(),
    supabase
      .from("profiles")
      .select("id, full_name")
      .in("role", ["admin", "staff"])
      .order("full_name")
      .limit(200),
  ]);
  const keep: Record<string, string> = {};
  if (filters.customerId) keep.customer = filters.customerId;
  if (filters.warehouseId) keep.warehouse = filters.warehouseId;
  if (filters.actorId) keep.actor = filters.actorId;

  return (
    <div className="mb-4 flex flex-col gap-4">
      <PresetLinks
        basePath="/reports/movements"
        params={keep}
        from={filters.from}
        to={filters.to}
        now={new Date()}
      />
      <form
        method="get"
        action="/reports/movements"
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
          คลัง
          <NativeSelect name="warehouse" defaultValue={filters.warehouseId}>
            <option value="">ทั้งหมด</option>
            {warehouses.map((warehouse) => (
              <option key={warehouse.id} value={warehouse.id}>
                {warehouse.code}
              </option>
            ))}
          </NativeSelect>
        </label>
        <label className="flex flex-col gap-1.5 text-base font-semibold">
          ผู้ทำรายการ
          <NativeSelect name="actor" defaultValue={filters.actorId}>
            <option value="">ทั้งหมด</option>
            {(staff.data ?? []).map((person) => (
              <option key={person.id} value={person.id}>
                {person.full_name || person.id.slice(0, 8)}
              </option>
            ))}
          </NativeSelect>
        </label>
        <Button type="submit" variant="secondary">
          <SearchIcon aria-hidden="true" />
          แสดง
        </Button>
        <fieldset className="flex flex-wrap gap-x-5 gap-y-2 md:col-span-3 lg:col-span-6">
          <legend className="mb-1 text-base font-semibold">
            ประเภทรายการ (ไม่เลือก = ทั้งหมด)
          </legend>
          {TYPE_OPTIONS.map(([value, label]) => (
            <label
              key={value}
              className="flex min-h-11 items-center gap-2 text-base"
            >
              <input
                type="checkbox"
                name="type"
                value={value}
                defaultChecked={filters.types.includes(value)}
                className="size-5 accent-foreground"
              />
              {label}
            </label>
          ))}
        </fieldset>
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
        icon={HistoryIcon}
        title="ช่วงวันที่ไม่ถูกต้อง (ต้องไม่เกิน 366 วัน และวันเริ่มต้องไม่เกินวันสิ้นสุด)"
      />
    );
  }
  const apiFilters = {
    from: filters.from,
    to: filters.to,
    customerId: filters.customerId || null,
    warehouseId: filters.warehouseId || null,
    actorId: filters.actorId || null,
    types: filters.types,
  };
  const result = await loadMovementsAction(apiFilters, null);
  if (!result.ok) {
    return <EmptyState icon={HistoryIcon} title={result.error.message} />;
  }
  if (result.data.rows.length === 0) {
    return (
      <EmptyState
        icon={HistoryIcon}
        title="ไม่มีการเคลื่อนไหวสต็อกในช่วงที่เลือก"
      />
    );
  }

  const query = new URLSearchParams({ from: filters.from, to: filters.to });
  if (filters.customerId) query.set("customer", filters.customerId);
  if (filters.warehouseId) query.set("warehouse", filters.warehouseId);
  if (filters.actorId) query.set("actor", filters.actorId);
  for (const type of filters.types) query.append("type", type);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex justify-end">
        <ExportButton href={`/api/reports/movements?${query}`} />
      </div>
      <MovementsTable
        key={query.toString()}
        filters={apiFilters}
        initialRows={result.data.rows}
        initialHasMore={result.data.hasMore}
      />
    </div>
  );
}

async function ControlsFromParams({
  searchParams,
}: {
  searchParams: PageProps<"/reports/movements">["searchParams"];
}) {
  return <Controls params={await searchParams} />;
}

async function ResultsFromParams({
  searchParams,
}: {
  searchParams: PageProps<"/reports/movements">["searchParams"];
}) {
  return <Results params={await searchParams} />;
}

export default function MovementsReportPage(
  props: PageProps<"/reports/movements">,
) {
  return (
    <>
      <PageHeader
        title="การเคลื่อนไหวสต็อก"
        description="ประวัติรับ-จ่าย-ย้าย-ปรับ ทุกรายการ ใครทำ เมื่อไหร่ ด้วยเหตุผลอะไร (แก้ไขหรือลบย้อนหลังไม่ได้)"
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
