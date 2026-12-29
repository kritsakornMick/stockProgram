import Link from "next/link";

import type { Category } from "@/lib/queries";
import { hrefWith } from "@/lib/params";
import { cn } from "@/lib/utils";

// The seven headings as a row of links; on a phone the row scrolls sideways.
export function CategoryChips({
  path,
  params,
  categories,
  current,
}: {
  path: string;
  params: Record<string, string | number | null | undefined>;
  categories: Category[];
  current: number | null;
}) {
  return (
    <nav
      aria-label="หัวข้อสินค้า"
      className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 pb-1 md:mx-0 md:flex-wrap md:px-0"
    >
      {[{ id: null, name: "ทั้งหมด" }, ...categories].map((item) => (
        <Link
          key={item.id ?? "all"}
          href={hrefWith(path, { ...params, category: item.id })}
          aria-current={item.id === current ? "page" : undefined}
          className={cn(
            "inline-flex min-h-11 shrink-0 items-center rounded-full border px-4 text-base font-semibold",
            item.id === current
              ? "border-primary bg-primary text-primary-foreground"
              : "border-border bg-card hover:bg-muted",
          )}
        >
          {item.name}
        </Link>
      ))}
    </nav>
  );
}
