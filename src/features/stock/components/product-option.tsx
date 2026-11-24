import { ProductThumb } from "@/components/product-thumb";
import type { ProductSuggestion } from "@/features/stock/types";

// One product in the suggestion list and in the picker: photo (or a box icon), SKU, name, the
// customer code and the stock on hand. A grid, so on a phone the stock sits under the name and
// the name is never squeezed; from `sm` up the stock is on the right.
export function ProductOptionContent({
  item,
  imageUrl,
}: {
  item: ProductSuggestion;
  imageUrl?: string;
}) {
  return (
    <span className="grid w-full grid-cols-[3rem_minmax(0,1fr)] items-center gap-x-3 gap-y-0.5 text-left sm:grid-cols-[3rem_minmax(0,1fr)_auto]">
      <ProductThumb
        url={imageUrl}
        className="row-span-3 size-12 sm:row-span-2"
      />
      <span className="flex min-w-0 items-baseline gap-2">
        <span className="truncate font-mono text-base font-semibold">
          {item.sku}
        </span>
        <span className="shrink-0 rounded-sm bg-muted px-1.5 font-mono text-xs text-muted-foreground">
          {item.customerCode}
        </span>
      </span>
      <span className="col-start-2 row-start-2 truncate text-base">
        {item.name}
      </span>
      <span className="col-start-2 row-start-3 text-sm text-muted-foreground tabular-nums sm:col-start-3 sm:row-span-2 sm:row-start-1 sm:self-center sm:text-right">
        คงเหลือ{" "}
        <span className="font-semibold text-foreground">
          {item.onHand.toLocaleString("th-TH")}
        </span>{" "}
        ชิ้น
      </span>
    </span>
  );
}
