import { SearchIcon } from "lucide-react";
import type { ReactNode } from "react";

import { NativeSelect } from "@/components/form-controls";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { CustomerOption } from "@/features/customers/queries";

// The filter bar of the money reports: customer, and either a date range or one "as of" day.
// A plain GET form, so the filters live in the URL.
export function ReportFilterForm({
  action,
  customers,
  customerId,
  allowAllCustomers = false,
  range,
  asOf,
  hidden = {},
  extra,
}: {
  action: string;
  customers: CustomerOption[];
  customerId: string;
  allowAllCustomers?: boolean;
  range?: { from: string; to: string };
  asOf?: string;
  hidden?: Record<string, string>;
  // One more filter field (for example the activity).
  extra?: ReactNode;
}) {
  return (
    <form
      method="get"
      action={action}
      className="mb-4 grid gap-3 rounded-xl border border-border bg-card p-4 md:grid-cols-3 lg:grid-cols-[1.4fr_1fr_1fr_1fr_auto] lg:items-end"
    >
      {Object.entries(hidden).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <label className="flex flex-col gap-1.5 text-base font-semibold">
        เจ้าของสินค้า
        <NativeSelect name="customer" defaultValue={customerId}>
          {allowAllCustomers ? <option value="">ทั้งหมด</option> : null}
          {customers.map((customer) => (
            <option key={customer.id} value={customer.id}>
              {customer.code} · {customer.name}
            </option>
          ))}
        </NativeSelect>
      </label>
      {range ? (
        <>
          <label className="flex flex-col gap-1.5 text-base font-semibold">
            ตั้งแต่วันที่
            <Input name="from" type="date" defaultValue={range.from} />
          </label>
          <label className="flex flex-col gap-1.5 text-base font-semibold">
            ถึงวันที่
            <Input name="to" type="date" defaultValue={range.to} />
          </label>
        </>
      ) : null}
      {extra}
      {asOf !== undefined ? (
        <label className="flex flex-col gap-1.5 text-base font-semibold md:col-span-2">
          ณ วันที่
          <Input name="asof" type="date" defaultValue={asOf} />
        </label>
      ) : null}
      <Button type="submit" variant="secondary">
        <SearchIcon aria-hidden="true" />
        แสดง
      </Button>
    </form>
  );
}
