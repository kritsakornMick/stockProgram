import { SearchIcon } from "lucide-react";

import { NativeSelect } from "@/components/form-controls";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { listCustomerOptions } from "@/features/customers/queries";
import { listWarehouseOptions } from "@/features/stock/queries";
import { daysBetween } from "@/lib/report-dates";
import {
  dateParam,
  intParam,
  uuidParam,
  type RawParams,
} from "@/lib/search-params";

export type StockReportFilters = {
  customerId: string;
  warehouseId: string;
  days: number | null;
  from: string;
  to: string;
  query: URLSearchParams;
};

// The filters of the stock reports that look at the whole warehouse (aging, expiring, count
// accuracy): an optional owner, an optional warehouse and, depending on the report, a number of
// days or a date range. Everything comes from the URL, so a filtered report can be linked and
// exported; each value is checked against the real options.
export async function loadStockReportFilters(
  params: RawParams,
  options: {
    defaultDays?: number;
    range?: { from: string; to: string };
    withCustomer?: boolean;
  } = {},
): Promise<
  StockReportFilters & {
    customers: { id: string; code: string; name: string }[];
    warehouses: { id: string; code: string; name: string }[];
  }
> {
  const [customers, warehouses] = await Promise.all([
    options.withCustomer === false
      ? Promise.resolve([])
      : listCustomerOptions({ activeOnly: false }),
    listWarehouseOptions(),
  ]);
  const requestedCustomer = uuidParam(params.customer);
  const customerId = customers.some((c) => c.id === requestedCustomer)
    ? requestedCustomer
    : "";
  const requestedWarehouse = uuidParam(params.warehouse);
  const warehouseId = warehouses.some((w) => w.id === requestedWarehouse)
    ? requestedWarehouse
    : "";
  const days =
    options.defaultDays === undefined
      ? null
      : (intParam(params.days, 0, 3650) ?? options.defaultDays);
  const from = options.range ? dateParam(params.from, options.range.from) : "";
  const to = options.range ? dateParam(params.to, options.range.to) : "";
  const query = new URLSearchParams();
  if (customerId) query.set("customer", customerId);
  if (warehouseId) query.set("warehouse", warehouseId);
  if (days !== null) query.set("days", String(days));
  if (options.range) {
    query.set("from", from);
    query.set("to", to);
  }
  return {
    customerId,
    warehouseId,
    days,
    from,
    to,
    query,
    customers,
    warehouses,
  };
}

export function isValidRange(from: string, to: string): boolean {
  const range = daysBetween(from, to);
  return range !== null && range >= 0 && range <= 365;
}

export function StockReportFilterForm({
  action,
  filters,
  showDays = false,
  showRange = false,
  showCustomer = true,
}: {
  action: string;
  filters: Awaited<ReturnType<typeof loadStockReportFilters>>;
  showDays?: boolean;
  showRange?: boolean;
  showCustomer?: boolean;
}) {
  return (
    <form
      method="get"
      action={action}
      className="mb-4 flex flex-wrap items-end gap-3 rounded-xl border border-border bg-card p-4"
    >
      {showCustomer ? (
        <label className="flex min-w-56 flex-col gap-1.5 text-base font-semibold">
          เจ้าของสินค้า
          <NativeSelect name="customer" defaultValue={filters.customerId}>
            <option value="">ทั้งหมด</option>
            {filters.customers.map((customer) => (
              <option key={customer.id} value={customer.id}>
                {customer.code} · {customer.name}
              </option>
            ))}
          </NativeSelect>
        </label>
      ) : null}
      <label className="flex min-w-44 flex-col gap-1.5 text-base font-semibold">
        คลัง
        <NativeSelect name="warehouse" defaultValue={filters.warehouseId}>
          <option value="">ทั้งหมด</option>
          {filters.warehouses.map((warehouse) => (
            <option key={warehouse.id} value={warehouse.id}>
              {warehouse.code}
            </option>
          ))}
        </NativeSelect>
      </label>
      {showDays ? (
        <label className="flex w-40 flex-col gap-1.5 text-base font-semibold">
          หมดอายุภายใน (วัน)
          <Input
            name="days"
            inputMode="numeric"
            defaultValue={filters.days ?? ""}
            autoComplete="off"
          />
        </label>
      ) : null}
      {showRange ? (
        <>
          <label className="flex flex-col gap-1.5 text-base font-semibold">
            ตั้งแต่วันที่
            <Input name="from" type="date" defaultValue={filters.from} />
          </label>
          <label className="flex flex-col gap-1.5 text-base font-semibold">
            ถึงวันที่
            <Input name="to" type="date" defaultValue={filters.to} />
          </label>
        </>
      ) : null}
      <Button type="submit" variant="secondary">
        <SearchIcon aria-hidden="true" />
        แสดง
      </Button>
    </form>
  );
}
