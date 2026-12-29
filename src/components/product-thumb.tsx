import { PackageIcon } from "lucide-react";

import { cn } from "@/lib/utils";

// The photo of a product, or a box when it has none.
export function ProductThumb({
  file,
  className,
}: {
  file: string | null;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted text-muted-foreground",
        className,
      )}
    >
      {file ? (
        // eslint-disable-next-line @next/next/no-img-element -- already compressed and served by the app
        <img
          src={`/api/photos/${file}`}
          alt=""
          loading="lazy"
          decoding="async"
          className="size-full object-cover"
        />
      ) : (
        <PackageIcon className="size-1/2" aria-hidden="true" />
      )}
    </span>
  );
}
