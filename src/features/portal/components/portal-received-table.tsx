import {
  CELL,
  MobileLabel,
  ResponsiveTable,
  ROW,
  Th,
} from "@/components/responsive-table";
import type { PortalReceivedRow } from "@/features/portal/types";
import { formatBbd, formatDateCe, formatNumber } from "@/lib/dates";
import { cn } from "@/lib/utils";

// Goods received for the brand owner: when, what (name and code), its BBD, how many and under
// which of the owner's own invoices. On a phone each receipt line is a card.
export function PortalReceivedTable({
  rows,
}: {
  rows: readonly PortalReceivedRow[];
}) {
  return (
    <ResponsiveTable
      caption="สินค้าที่รับเข้า"
      testId="portal-received-table"
      minWidth="md:min-w-[48rem]"
      head={
        <>
          <Th en="Date of receive" th="วันที่รับ" className="w-36" />
          <Th en="Material Code / Description" th="รหัสและชื่อสินค้า" />
          <Th en="BBD" th="วันหมดอายุ" className="w-36" />
          <Th en="Qty in EA" th="จำนวน (EA)" right className="w-32" />
          <Th
            en="Invoice No. (brand owner)"
            th="เลขที่ Invoice เจ้าของสินค้า"
            className="w-56"
          />
        </>
      }
    >
      {rows.map((row, index) => (
        <tr key={index} className={ROW}>
          <td
            className={cn(
              CELL,
              "col-start-1 row-start-2 text-[14px] tabular-nums md:align-middle",
            )}
          >
            <MobileLabel>วันที่รับ</MobileLabel>
            {formatDateCe(row.receivedDate)}
          </td>
          <td className={cn(CELL, "col-start-1 row-start-1 md:align-middle")}>
            <span className="block text-[15px] leading-snug font-semibold">
              {row.description}
            </span>
            <span
              className="block truncate font-mono text-[13px] text-muted-foreground"
              title={row.materialCode}
            >
              {row.materialCode}
            </span>
          </td>
          <td
            className={cn(
              CELL,
              "col-start-2 row-start-2 text-right text-[14px] tabular-nums md:text-left md:align-middle",
            )}
          >
            <MobileLabel>BBD</MobileLabel>
            {formatBbd(row.bbd)}
          </td>
          <td
            className={cn(
              CELL,
              "col-start-2 row-start-1 text-right tabular-nums md:align-middle",
            )}
          >
            <span className="block text-[18px] leading-tight font-bold text-success-soft-foreground md:text-[15px]">
              +{formatNumber(Math.abs(row.qtyEa))}
            </span>
            <span className="block text-[13px] text-muted-foreground md:hidden">
              EA
            </span>
          </td>
          <td className={cn(CELL, "col-span-2 md:align-middle")}>
            <MobileLabel>Invoice</MobileLabel>
            <span className="font-mono text-[13px]">
              {row.invoiceNo ?? "-"}
            </span>
          </td>
        </tr>
      ))}
    </ResponsiveTable>
  );
}
