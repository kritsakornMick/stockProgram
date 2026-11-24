import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export type Column<Row> = {
  key: string;
  header: string;
  // A smaller second line under the header (for example the Thai name under an English one).
  subheader?: string;
  cell: (row: Row) => ReactNode;
  // Numbers are right-aligned and tabular; codes (SKU, QR, locations) use the mono font.
  align?: "left" | "right";
  mono?: boolean;
  className?: string;
};

// White card table (DESIGN §6): muted header row, hover row, sticky header. Below 768px each row
// becomes a stacked card whose cells show their header as a label. One DOM, styled by CSS, so
// text appears only once on the page.
export function DataTable<Row>({
  columns,
  rows,
  getRowKey,
  caption,
  className,
}: {
  columns: readonly Column<Row>[];
  rows: readonly Row[];
  getRowKey: (row: Row) => string;
  caption: string;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "relative overflow-x-auto rounded-xl md:border md:border-border md:bg-card",
        className,
      )}
    >
      <table className="block w-full text-left md:table md:text-[14px]">
        <caption className="sr-only">{caption}</caption>
        <thead className="hidden md:table-header-group">
          <tr>
            {columns.map((column) => (
              <th
                key={column.key}
                scope="col"
                className={cn(
                  "sticky top-0 bg-muted px-3 py-2.5 text-[13px] font-semibold text-foreground",
                  column.align === "right" && "text-right",
                )}
              >
                {column.header}
                {column.subheader ? (
                  <span className="block text-[12px] font-normal text-muted-foreground">
                    {column.subheader}
                  </span>
                ) : null}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="block md:table-row-group">
          {rows.map((row) => (
            <tr
              key={getRowKey(row)}
              className="mb-3 block rounded-xl border border-border bg-card p-3 hover:bg-muted md:mb-0 md:table-row md:rounded-none md:border-0 md:border-t md:p-0"
            >
              {columns.map((column) => (
                <td
                  key={column.key}
                  data-label={column.header}
                  className={cn(
                    "flex items-start justify-between gap-3 py-1 text-base before:text-[13px] before:font-medium before:text-muted-foreground before:content-[attr(data-label)] md:table-cell md:px-3 md:py-2.5 md:text-[14px] md:before:hidden",
                    column.align === "right" && "tabular-nums md:text-right",
                    column.mono && "font-mono whitespace-nowrap",
                    column.className,
                  )}
                >
                  <span className="min-w-0 text-right break-words md:text-inherit">
                    {column.cell(row)}
                  </span>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
