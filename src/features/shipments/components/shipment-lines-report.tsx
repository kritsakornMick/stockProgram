import {
  ChevronLeftIcon,
  ChevronRightIcon,
  CloudOffIcon,
  ImageIcon,
  TruckIcon,
} from "lucide-react";
import Link from "next/link";
import { connection } from "next/server";

import { ActiveFilters, type FilterChip } from "@/components/active-filters";
import { EmptyState } from "@/components/empty-state";
import { ExportButton } from "@/components/export-button";
import { FilterBar, FilterField } from "@/components/filter-bar";
import { NativeSelect } from "@/components/form-controls";
import { LinkButton } from "@/components/link-button";
import {
  CELL,
  MobileLabel,
  ROW,
  ResponsiveTable,
  Th,
} from "@/components/responsive-table";
import { SearchField } from "@/components/search-field";
import { StatusBadge } from "@/components/status-badge";
import { Input } from "@/components/ui/input";
import { listCustomerOptions } from "@/features/customers/queries";
import { PresetLinks } from "@/features/stock/components/preset-links";
import { requireRole } from "@/lib/auth";
import {
  bangkokDay,
  formatDate,
  formatDateCe,
  formatNumber,
} from "@/lib/dates";
import { resolvePreset } from "@/lib/report-dates";
import {
  dateParam,
  textParam,
  uuidParam,
  type RawParams,
} from "@/lib/search-params";
import { cn } from "@/lib/utils";
import type { ShipmentReportLine } from "../line-columns";
import { loadShipmentLines, shipmentLinesFilterSchema } from "../line-queries";
import {
  SHIPMENT_STATUSES,
  SHIPMENT_STATUS_LABELS,
  isShipmentStatus,
  shipmentStatusKey,
} from "../status";
import { ActivityTag } from "./activity-tag";
import { TrackingNumber } from "./tracking-number";

const PAGE_ROWS = 200;
// The report has many columns: slightly narrower cell padding on a desktop.
const DENSE = "md:px-3";

function LineRow({
  row,
  portal,
}: {
  row: ShipmentReportLine;
  portal: boolean;
}) {
  const status = isShipmentStatus(row.delivery_status)
    ? row.delivery_status
    : null;
  const detailHref = `/portal/shipments/${encodeURIComponent(row.issue_no)}`;
  return (
    <tr className={ROW}>
      <td className={cn(CELL, DENSE, "col-start-1 row-start-1")}>
        {portal ? (
          <Link
            href={detailHref}
            prefetch={false}
            className="inline-flex min-h-11 items-center font-mono text-[14px] font-bold text-primary-hover underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring md:min-h-0"
          >
            {row.issue_no}
          </Link>
        ) : (
          <span className="block font-mono text-[14px] font-bold">
            {row.issue_no}
          </span>
        )}
        <span className="block text-[13px] text-muted-foreground tabular-nums">
          ส่ง {formatDateCe(row.shipped_date)}
        </span>
        {!portal && row.customer_code ? (
          <span className="mt-1 inline-flex rounded-sm border border-border bg-muted px-1.5 font-mono text-[12px] font-semibold">
            {row.customer_code}
          </span>
        ) : null}
      </td>
      <td
        className={cn(
          CELL,
          DENSE,
          "col-start-2 row-start-1 text-right md:text-left",
        )}
      >
        {status ? (
          <StatusBadge status={shipmentStatusKey(status)} />
        ) : (
          <span>{row.delivery_status}</span>
        )}
        {row.delivered_at ? (
          <span className="mt-1 block text-[13px] text-muted-foreground tabular-nums">
            ถึง {formatDateCe(bangkokDay(row.delivered_at))}
          </span>
        ) : null}
      </td>
      <td className={cn(CELL, DENSE, "col-start-1 row-start-2")}>
        <span className="block font-mono text-[13px] font-semibold">
          {row.sku}
        </span>
        <span className="block leading-snug font-semibold">
          {row.product_name}
        </span>
        {row.product_description ? (
          <span className="block text-[13px] text-muted-foreground">
            {row.product_description}
          </span>
        ) : null}
        {row.lot_no || row.expiry_date || row.received_date ? (
          <span className="mt-1 flex flex-wrap gap-x-3 text-[13px] tabular-nums">
            <span>
              <span className="text-muted-foreground">ล็อต </span>
              <span className="font-mono font-semibold">
                {row.lot_no ?? "-"}
              </span>
            </span>
            <span>
              <span className="text-muted-foreground">BBD </span>
              <span className="font-semibold">
                {formatDateCe(row.expiry_date)}
              </span>
            </span>
            <span className="text-muted-foreground">
              <span>รับเข้า </span>
              <span>{formatDateCe(row.received_date)}</span>
            </span>
          </span>
        ) : null}
      </td>
      <td
        className={cn(
          CELL,
          DENSE,
          "col-start-2 row-start-2 text-right text-[18px] font-bold tabular-nums md:text-[15px]",
        )}
      >
        {formatNumber(row.qty_ea)}
      </td>
      <td className={cn(CELL, DENSE, "col-span-2 md:col-span-1")}>
        <MobileLabel>ผู้รับ</MobileLabel>
        <span className="font-semibold">{row.recipient_name}</span>
        {row.recipient_phone ? (
          <span className="block font-mono text-[13px]">
            {row.recipient_phone}
          </span>
        ) : null}
        <span className="line-clamp-2 text-[13px] text-muted-foreground">
          {row.recipient_address}
          {row.recipient_postcode ? ` ${row.recipient_postcode}` : ""}
        </span>
      </td>
      <td className={cn(CELL, DENSE, "col-span-2 md:col-span-1")}>
        <TrackingNumber
          carrier={row.carrier}
          trackingNo={row.carrier_tracking_no}
        />
        {row.delivery_doc_no &&
        row.delivery_doc_no !== row.carrier_tracking_no ? (
          <span className="block text-[13px] text-muted-foreground">
            เอกสาร{" "}
            <span className="font-mono text-foreground">
              {row.delivery_doc_no}
            </span>
          </span>
        ) : null}
      </td>
      <td
        className={cn(
          CELL,
          DENSE,
          "col-span-2 md:col-span-1",
          !row.activity_ref &&
            !row.note &&
            row.proof_count === 0 &&
            "max-md:hidden",
        )}
      >
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1 md:flex-col md:items-start">
          {row.activity_ref ? (
            <ActivityTag activity={row.activity_ref} />
          ) : null}
          {row.note ? (
            <span className="text-[13px] break-words text-muted-foreground">
              {row.note}
            </span>
          ) : null}
          {row.proof_count > 0 ? (
            portal ? (
              <Link
                href={`${detailHref}#proofs`}
                prefetch={false}
                className="inline-flex min-h-11 items-center gap-1 text-[13px] font-semibold text-primary-hover underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring md:min-h-0"
              >
                <ImageIcon className="size-4" aria-hidden="true" />
                หลักฐาน {formatNumber(row.proof_count)}
              </Link>
            ) : (
              <span className="inline-flex items-center gap-1 text-[13px]">
                <ImageIcon className="size-4" aria-hidden="true" />
                หลักฐาน {formatNumber(row.proof_count)}
              </span>
            )
          ) : null}
          {!row.activity_ref && !row.note && row.proof_count === 0 ? (
            <span className="text-muted-foreground">-</span>
          ) : null}
        </span>
      </td>
    </tr>
  );
}

// The shipment allocation report (one row per product and lot of each shipment) for staff and, with
// `portal`, for the brand owner (own shipments only, no owner column). No money anywhere. The
// Excel export has the full column list; the screen groups it into readable cells.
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
  const now = new Date();
  const defaults = resolvePreset("this-month", now);
  const status = textParam(raw.status, 20);
  const parsed = shipmentLinesFilterSchema.safeParse({
    from: dateParam(raw.from, defaults.from),
    to: dateParam(raw.to, defaults.to),
    customer: portal ? null : uuidParam(raw.customer) || null,
    status: isShipmentStatus(status) ? status : null,
    q: textParam(raw.q, 100),
  });
  const path = portal ? "/portal/shipment-lines" : "/reports/shipment-lines";
  if (!parsed.success)
    return (
      <EmptyState
        icon={TruckIcon}
        title="ช่วงวันที่ไม่ถูกต้อง"
        description="วันเริ่มต้องไม่เกินวันสิ้นสุด และช่วงวันที่ต้องไม่เกิน 366 วัน"
        action={
          <LinkButton href={path} variant="secondary" prefetch={false}>
            กลับไปเดือนนี้
          </LinkButton>
        }
      />
    );
  const filters = parsed.data;
  const customers = portal
    ? []
    : await listCustomerOptions({ activeOnly: false });
  const cursor = textParam(raw.cursor, 200) || null;
  const rows = await loadShipmentLines(filters, portal, cursor, PAGE_ROWS);
  const query = new URLSearchParams({
    from: filters.from,
    to: filters.to,
    q: filters.q,
  });
  if (filters.customer) query.set("customer", filters.customer);
  if (filters.status) query.set("status", filters.status);
  const next = new URLSearchParams(query);
  if (rows?.length === PAGE_ROWS) next.set("cursor", rows[198]!.sort_key);
  const shown = rows?.slice(0, PAGE_ROWS - 1) ?? [];

  // The same report without one filter (the chips under the filter bar).
  const without = (key: string) => {
    const rest = new URLSearchParams(query);
    rest.delete(key);
    if (key === "from") rest.delete("to");
    if (!rest.get("q")) rest.delete("q");
    const text = rest.toString();
    return text ? `${path}?${text}` : path;
  };
  const isDefaultRange =
    filters.from === defaults.from && filters.to === defaults.to;
  const customerCode = customers.find(
    (customer) => customer.id === filters.customer,
  )?.code;
  const chips: FilterChip[] = [
    {
      key: "range",
      label: `${formatDate(filters.from)} – ${formatDate(filters.to)}`,
      removeHref: isDefaultRange ? undefined : without("from"),
    },
    ...(filters.customer
      ? [
          {
            key: "customer",
            label: `เจ้าของสินค้า: ${customerCode ?? "ที่เลือก"}`,
            removeHref: without("customer"),
          },
        ]
      : []),
    ...(filters.status
      ? [
          {
            key: "status",
            label: `สถานะ: ${SHIPMENT_STATUS_LABELS[filters.status]}`,
            removeHref: without("status"),
          },
        ]
      : []),
    ...(filters.q
      ? [
          {
            key: "q",
            label: `ค้นหา: ${filters.q}`,
            removeHref: without("q"),
          },
        ]
      : []),
  ];
  const presetParams: Record<string, string> = {};
  if (filters.q) presetParams.q = filters.q;
  if (filters.status) presetParams.status = filters.status;
  if (filters.customer) presetParams.customer = filters.customer;

  return (
    <div className="flex flex-col gap-4" data-testid="shipment-lines-report">
      <FilterBar
        action={path}
        presets={
          <PresetLinks
            basePath={path}
            variant="segmented"
            params={presetParams}
            from={filters.from}
            to={filters.to}
            now={now}
          />
        }
        fields={
          <>
            <FilterField
              label="ตั้งแต่วันที่"
              htmlFor="lines-from"
              className="sm:w-44"
            >
              <Input
                id="lines-from"
                type="date"
                name="from"
                defaultValue={filters.from}
              />
            </FilterField>
            <FilterField
              label="ถึงวันที่"
              htmlFor="lines-to"
              className="sm:w-44"
            >
              <Input
                id="lines-to"
                type="date"
                name="to"
                defaultValue={filters.to}
              />
            </FilterField>
            {!portal ? (
              <FilterField
                label="เจ้าของสินค้า"
                htmlFor="lines-customer"
                className="sm:w-44"
              >
                <NativeSelect
                  id="lines-customer"
                  name="customer"
                  defaultValue={filters.customer ?? ""}
                >
                  <option value="">ทั้งหมด</option>
                  {customers.map((customer) => (
                    <option key={customer.id} value={customer.id}>
                      {customer.code}
                    </option>
                  ))}
                </NativeSelect>
              </FilterField>
            ) : null}
            <FilterField
              label="สถานะ"
              htmlFor="lines-status"
              className="sm:w-52"
            >
              <NativeSelect
                id="lines-status"
                name="status"
                defaultValue={filters.status ?? ""}
              >
                <option value="">ทั้งหมด (ยกเว้นยกเลิก)</option>
                {SHIPMENT_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {SHIPMENT_STATUS_LABELS[s]}
                  </option>
                ))}
              </NativeSelect>
            </FilterField>
          </>
        }
        activeCount={
          (isDefaultRange ? 0 : 1) +
          (filters.customer ? 1 : 0) +
          (filters.status ? 1 : 0)
        }
        search={
          <SearchField
            id="lines-q"
            defaultValue={filters.q}
            placeholder="สินค้า ล็อต ผู้รับ กิจกรรม หรือเลขพัสดุ"
          />
        }
        submitLabel="แสดงรายงาน"
        extra={
          <ExportButton
            href={`${portal ? "/api/portal" : "/api/reports"}/shipment-lines?${query}`}
          />
        }
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ActiveFilters chips={chips} clearHref={path} />
        {rows && rows.length > 0 ? (
          <p className="text-[14px] text-muted-foreground tabular-nums">
            {formatNumber(shown.length)} แถว
            {rows.length === PAGE_ROWS
              ? " · มีหน้าถัดไป ส่งออก Excel เพื่อดูทั้งหมด"
              : ""}
          </p>
        ) : null}
      </div>
      {rows === null ? (
        <EmptyState
          icon={CloudOffIcon}
          tone="error"
          title="โหลดรายงานไม่สำเร็จ"
          description="อาจเป็นเพราะการเชื่อมต่อขัดข้องชั่วคราว กรุณาลองใหม่อีกครั้ง"
          action={
            <LinkButton href={`${path}?${query}`} prefetch={false}>
              ลองใหม่
            </LinkButton>
          }
        />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={TruckIcon}
          title="ไม่มีรายการรับ-ส่งสินค้าในช่วงที่เลือก"
          description="ลองเลือกช่วงวันที่ให้กว้างขึ้น หรือล้างตัวกรองสถานะและคำค้นหา"
        />
      ) : (
        <>
          <ResponsiveTable
            caption="รายงานรับ-ส่งสินค้า"
            testId="shipment-lines-table"
            minWidth="md:min-w-[60rem]"
            head={
              <>
                <Th
                  en="Shipment No."
                  th="เลขที่ / วันที่ส่ง"
                  className="w-40 px-3"
                />
                <Th en="Status" th="สถานะ" className="w-28 px-3" />
                <Th
                  en="Product / Lot / BBD"
                  th="สินค้า / ล็อต / วันหมดอายุ"
                  className="px-3"
                />
                <Th en="Quantity" th="จำนวน" right className="w-20 px-3" />
                <Th en="Recipient" th="ผู้รับ" className="w-52 px-3" />
                <Th
                  en="Carrier / Tracking"
                  th="ขนส่ง / เลขพัสดุ"
                  className="w-48 px-3"
                />
                <Th
                  en="Activity / Proofs"
                  th="กิจกรรม / หลักฐาน"
                  className="w-48 px-3"
                />
              </>
            }
          >
            {shown.map((row) => (
              <LineRow key={row.sort_key} row={row} portal={portal} />
            ))}
          </ResponsiveTable>
          {cursor || rows.length === PAGE_ROWS ? (
            <nav
              aria-label="หน้าของรายงาน"
              className="flex flex-wrap items-center gap-2"
            >
              {cursor ? (
                <LinkButton
                  href={`${path}?${query}`}
                  variant="secondary"
                  prefetch={false}
                >
                  <ChevronLeftIcon aria-hidden="true" />
                  กลับหน้าแรก
                </LinkButton>
              ) : null}
              {rows.length === PAGE_ROWS ? (
                <LinkButton
                  href={`${path}?${next}`}
                  variant="secondary"
                  prefetch={false}
                >
                  หน้าถัดไป
                  <ChevronRightIcon aria-hidden="true" />
                </LinkButton>
              ) : null}
            </nav>
          ) : null}
        </>
      )}
    </div>
  );
}
