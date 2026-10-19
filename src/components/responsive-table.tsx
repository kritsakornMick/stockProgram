import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

// The report tables (portal and staff reports). On a desktop: a white card, comfortable 48px+ rows
// with a soft hover, and a header that sticks to the top of the window from 1280px, where every table
// fits the page (below that a wide table scrolls sideways inside its card, so it cannot stick).
// Below 768px every row becomes a card of its own, laid out by the row's own grid classes, so the
// main information never needs sideways scrolling. One DOM for both sizes.

// A header cell: the English report field (the brand owner reads English report fields), with the
// Thai name under it.
export function Th({
  en,
  th,
  right,
  className,
}: {
  en: string;
  th: string;
  right?: boolean;
  className?: string;
}) {
  return (
    <th
      scope="col"
      className={cn(
        "sticky top-0 z-10 bg-muted px-4 py-3 align-bottom font-normal first:rounded-tl-xl last:rounded-tr-xl",
        right && "text-right",
        className,
      )}
    >
      <span className="block text-[13px] leading-snug font-semibold text-foreground">
        {en}
      </span>
      <span className="block text-[13px] leading-snug text-muted-foreground">
        {th}
      </span>
    </th>
  );
}

export function ResponsiveTable({
  caption,
  head,
  children,
  testId,
  minWidth,
}: {
  caption: string;
  head: ReactNode;
  children: ReactNode;
  testId: string;
  // The narrowest the desktop table may get before it scrolls sideways (tablets only).
  minWidth: string;
}) {
  return (
    <div className="md:overflow-x-auto md:rounded-xl md:border md:border-border md:bg-card xl:overflow-visible">
      <table
        className={cn("block w-full text-left text-[14px] md:table", minWidth)}
        data-testid={testId}
      >
        <caption className="sr-only">{caption}</caption>
        <thead className="hidden md:table-header-group">
          <tr>{head}</tr>
        </thead>
        <tbody className="flex flex-col gap-3 md:table-row-group">
          {children}
        </tbody>
      </table>
    </div>
  );
}

// The classes of a body row: a card on a phone, a table row with a hover from 768px.
export const ROW =
  "grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-2.5 rounded-xl border border-border bg-card p-4 md:table-row md:rounded-none md:border-0 md:border-t md:bg-transparent md:p-0 md:hover:bg-muted/60";

// The classes of a body cell (top-aligned, 12px/16px padding on a desktop).
export const CELL = "block min-w-0 md:table-cell md:px-4 md:py-3 md:align-top";

// A small label in front of a value on a phone, where the column header is not shown.
export function MobileLabel({ children }: { children: ReactNode }) {
  return (
    <span className="mr-1.5 text-[13px] font-medium text-muted-foreground md:hidden">
      {children}
    </span>
  );
}
