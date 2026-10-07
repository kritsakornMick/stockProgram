import { LiveRefresh } from "@/components/live-refresh";
import { uuidParam } from "@/lib/search-params";

// Live refresh for a detail page whose id comes from the route (docs/phase-3 B2). The id is
// checked before it goes into a realtime filter.

export async function LiveForId({
  params,
  kind,
}: {
  params: Promise<{ id: string }>;
  kind: "receipt" | "issue";
}) {
  const id = uuidParam((await params).id);
  if (!id) return null;
  return (
    <LiveRefresh
      liveKey={`${kind}-${id}`}
      subscriptions={
        kind === "receipt"
          ? [
              { table: "inbound_receipts", filter: `id=eq.${id}` },
              { table: "stock_levels" },
            ]
          : [
              { table: "outbound_issues", filter: `id=eq.${id}` },
              { table: "stock_levels" },
            ]
      }
      className="mb-3"
    />
  );
}

export async function LiveForProduct({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const id = uuidParam((await params).id);
  if (!id) return null;
  return (
    <LiveRefresh
      liveKey={`product-${id}`}
      subscriptions={[{ table: "stock_levels", filter: `product_id=eq.${id}` }]}
      className="mb-3"
    />
  );
}
