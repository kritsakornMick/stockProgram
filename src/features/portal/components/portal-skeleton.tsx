import { Skeleton } from "@/components/ui/skeleton";

// Loading placeholders shaped like the portal screens (DESIGN §6: skeletons, no page spinners), so
// nothing jumps when the data arrives. They are hidden from screen readers; the status line says
// "กำลังโหลด…".

function Loading() {
  return (
    <span role="status" className="sr-only">
      กำลังโหลด…
    </span>
  );
}

export function TableSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div
      aria-hidden="true"
      className="overflow-hidden rounded-xl border border-border bg-card"
    >
      <div className="hidden h-12 bg-muted md:block" />
      {Array.from({ length: rows }, (_, index) => (
        <div
          key={index}
          className="flex items-center gap-3 border-t border-border p-3 first:border-t-0 md:px-4 md:first:border-t"
        >
          <Skeleton className="size-12 shrink-0 rounded-lg" />
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton className="h-4 w-2/5" />
            <Skeleton className="h-3.5 w-1/4" />
          </div>
          <Skeleton className="hidden h-4 w-24 md:block" />
          <Skeleton className="h-6 w-16" />
        </div>
      ))}
    </div>
  );
}

export function FilterSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="flex flex-col gap-3 rounded-xl border border-border bg-card p-3 md:p-4"
    >
      <Skeleton className="h-9 w-full max-w-md rounded-full" />
      <div className="flex flex-col gap-3 md:flex-row md:items-end">
        <Skeleton className="h-11 w-full md:w-72" />
        <Skeleton className="h-11 w-full rounded-full md:w-28" />
        <Skeleton className="hidden h-11 w-36 rounded-full md:ml-auto md:block" />
      </div>
    </div>
  );
}

export function TabsSkeleton() {
  return (
    <Skeleton
      aria-hidden="true"
      className="h-[54px] w-full max-w-3xl rounded-full"
    />
  );
}

// The home of the portal: heading, four KPI cards, the tabs, the filter bar and the list.
export function PortalHomeSkeleton() {
  return (
    <div className="flex flex-col gap-5" data-testid="portal-loading">
      <Loading />
      <div aria-hidden="true" className="flex flex-col gap-2">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-8 w-72 max-w-full" />
      </div>
      <div
        aria-hidden="true"
        className="grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-4"
      >
        {[0, 1, 2, 3].map((key) => (
          <div
            key={key}
            className="flex h-36 flex-col gap-3 rounded-xl border border-border bg-card p-4 md:p-5"
          >
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-9 w-1/2" />
            <Skeleton className="mt-auto h-3.5 w-3/4" />
          </div>
        ))}
      </div>
      <TabsSkeleton />
      <FilterSkeleton />
      <TableSkeleton />
    </div>
  );
}

// A list page of the portal below its heading and tabs (the shipment-lines report, orders).
export function PortalListSkeleton() {
  return (
    <div className="flex flex-col gap-4">
      <Loading />
      <FilterSkeleton />
      <TableSkeleton />
    </div>
  );
}

// The shipment page: the header card, then the recipient, the items and the timeline.
export function ShipmentDetailSkeleton() {
  return (
    <div className="flex flex-col gap-4">
      <Loading />
      <div
        aria-hidden="true"
        className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 md:p-6"
      >
        <Skeleton className="h-4 w-48" />
        <Skeleton className="h-9 w-80 max-w-full" />
        <Skeleton className="h-4 w-64 max-w-full" />
      </div>
      <div
        aria-hidden="true"
        className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]"
      >
        <div className="flex flex-col gap-4">
          <Skeleton className="h-32 w-full rounded-xl" />
          <TableSkeleton rows={3} />
        </div>
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    </div>
  );
}
