import { PackageIcon } from "lucide-react";

import { cn } from "@/lib/utils";

// The photo of a product, or a placeholder (a box icon) when it has none or photos are not set up.
// `url` is a presigned link of an hour; the picture is already compressed, so a plain <img> is used.
export function ProductThumb({
  url,
  alt = "",
  className,
}: {
  url?: string | null;
  alt?: string;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted text-muted-foreground",
        className,
      )}
      data-testid="product-thumb"
      data-has-image={url ? "true" : "false"}
    >
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element -- a presigned R2 link; next/image would need the bucket host and re-encode an already compressed photo
        <img
          src={url}
          alt={alt}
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
