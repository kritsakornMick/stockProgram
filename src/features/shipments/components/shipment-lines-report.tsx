import { TruckIcon, SearchIcon } from "lucide-react";
import { connection } from "next/server";
import { DataTable } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { ExportButton } from "@/components/export-button";
import { NativeSelect } from "@/components/form-controls";
import { LinkButton } from "@/components/link-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { listCustomerOptions } from "@/features/customers/queries";
import { requireRole } from "@/lib/auth";
import { formatDateCe } from "@/lib/dates";
import { resolvePreset } from "@/lib/report-dates";
import {
  dateParam,
  textParam,
  uuidParam,
  type RawParams,
} from "@/lib/search-params";
import { shipmentLineColumns, type ShipmentReportLine } from "../line-columns";
import { loadShipmentLines, shipmentLinesFilterSchema } from "../line-queries";
import {
  SHIPMENT_STATUSES,
  SHIPMENT_STATUS_LABELS,
  isShipmentStatus,
} from "../status";

export async function ShipmentLinesReport({
  searchParams,
  portal = false,
}: {
  searchParams: Promise<RawParams>;
  portal?: boolean;
}) {
  await connection();
  await requireRole(portal ? ["customer"] : ["admin", "staff"]);
  const raw = await searchParams;
  const defaults = resolvePreset("this-month");
  const status = textParam(raw.status, 20);
  const parsed = shipmentLinesFilterSchema.safeParse({
    from: dateParam(raw.from, defaults.from),
    to: dateParam(raw.to, defaults.to),
    customer: portal ? null : uuidParam(raw.customer) || null,
    status: isShipmentStatus(status) ? status : null,
    q: textParam(raw.q, 100),
  });
  if (!parsed.success)
    return (
      <EmptyState
        icon={TruckIcon}
        title="ช่วงวันที่ไม่ถูกต้อง (ไม่เกิน 366 วัน)"
      />
    );
  const filters = parsed.data;
  const path = portal ? "/portal/shipment-lines" : "/reports/shipment-lines";
  const customers = portal
    ? []
    : await listCustomerOptions({ activeOnly: false });
  const rows = await loadShipmentLines(
    filters,
    portal,
    textParam(raw.cursor, 200) || null,
    200,
  );
  const query = new URLSearchParams({
    from: filters.from,
    to: filters.to,
    q: filters.q,
  });
  if (filters.customer) query.set("customer", filters.customer);
  if (filters.status) query.set("status", filters.status);
  const columns = shipmentLineColumns(portal);
  const next = new URLSearchParams(query);
  if (rows?.length === 200) next.set("cursor", rows[198]!.sort_key);
  const shown = rows?.slice(0, 199) ?? [];
  return (
    <div className="flex flex-col gap-4" data-testid="shipment-lines-report">
      {portal ? (
        <nav aria-label="หมวดข้อมูล">
          <LinkButton href="/portal?tab=shipments" variant="secondary">
            รายการส่งของ
          </LinkButton>
        </nav>
      ) : null}
      <form
        method="get"
        action={path}
        className="grid gap-3 rounded-xl border border-border bg-card p-4 md:grid-cols-3"
      >
        <label className="flex flex-col gap-1.5 font-semibold">
          ตั้งแต่วันที่
          <Input type="date" name="from" defaultValue={filters.from} />
        </label>
        <label className="flex flex-col gap-1.5 font-semibold">
          ถึงวันที่
          <Input type="date" name="to" defaultValue={filters.to} />
        </label>
        {!portal ? (
          <label className="flex flex-col gap-1.5 font-semibold">
            เจ้าของสินค้า
            <NativeSelect name="customer" defaultValue={filters.customer ?? ""}>
              <option value="">ทั้งหมด</option>
              {customers.map((customer) => (
                <option key={customer.id} value={customer.id}>
                  {customer.code}
                </option>
              ))}
            </NativeSelect>
          </label>
        ) : null}
        <label className="flex flex-col gap-1.5 font-semibold">
          สถานะ
          <NativeSelect name="status" defaultValue={filters.status ?? ""}>
            <option value="">ทั้งหมด (ยกเว้นยกเลิก)</option>
            {SHIPMENT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {SHIPMENT_STATUS_LABELS[s]}
              </option>
            ))}
          </NativeSelect>
        </label>
        <label className="flex flex-col gap-1.5 font-semibold">
          ค้นหา
          <Input
            name="q"
            defaultValue={filters.q}
            maxLength={100}
            placeholder="สินค้า ล็อต ผู้รับ กิจกรรม หรือเลขพัสดุ"
          />
        </label>
        <Button type="submit" variant="secondary" className="self-end">
          <SearchIcon aria-hidden="true" />
          แสดงรายงาน
        </Button>
      </form>
      {rows === null ? (
        <EmptyState
          icon={TruckIcon}
          title="โหลดรายงานไม่สำเร็จ กรุณาลองใหม่อีกครั้ง"
        />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={TruckIcon}
          title="ไม่มีรายการรับ-ส่งสินค้าในช่วงที่เลือก"
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p>
              {shown.length.toLocaleString("th-TH")} แถว
              {rows.length === 200
                ? " · มีหน้าถัดไป ส่งออก Excel เพื่อดูทั้งหมด"
                : ""}
            </p>
            <ExportButton
              href={`${portal ? "/api/portal" : "/api/reports"}/shipment-lines?${query}`}
            />
          </div>
          <DataTable<ShipmentReportLine>
            caption="รายงานรับ-ส่งสินค้า"
            rows={shown}
            getRowKey={(row) => row.sort_key}
            columns={columns.slice(1).map((column) => ({
              key: column.header,
              header: column.thai,
              align: column.type === "integer" ? ("right" as const) : undefined,
              cell: (row) => {
                const value = column.value(row);
                return column.type === "date"
                  ? formatDateCe(typeof value === "string" ? value : null)
                  : typeof value === "number"
                    ? value.toLocaleString("th-TH")
                    : String(value ?? "-");
              },
            }))}
          />
          {rows.length === 200 ? (
            <LinkButton href={`${path}?${next}`} variant="secondary">
              หน้าถัดไป
            </LinkButton>
          ) : null}
        </>
      )}
    </div>
  );
}
