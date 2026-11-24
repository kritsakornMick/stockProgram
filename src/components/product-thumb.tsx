"use client";

import { PackageIcon } from "lucide-react";
import { useState } from "react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { nextShownUrl } from "@/lib/product-image";
import { cn } from "@/lib/utils";

// The photo of a product, or a placeholder (a box icon) when it has none, photos are not set up, or
// the link fails to load. `url` is a presigned link of an hour; the picture is already compressed,
// so a plain <img> is used. With `zoomable` the photo is a button that opens a larger preview
// (Esc or "ปิด" closes it). The thumbnail keeps the link it loaded while a refresh hands it a new
// link of the same photo, so a screen that refreshes itself does not reload every picture.
export function ProductThumb({
  url,
  alt = "",
  className,
  zoomable = false,
}: {
  url?: string | null;
  alt?: string;
  className?: string;
  zoomable?: boolean;
}) {
  const [shown, setShown] = useState<string | null>(url ?? null);
  const [failed, setFailed] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  const next = nextShownUrl(shown, url ?? null, failed);
  if (next !== shown) setShown(next);

  const src = next !== null && next !== failed ? next : null;
  const picture = src ? (
    // eslint-disable-next-line @next/next/no-img-element -- a presigned R2 link; next/image would need the bucket host and re-encode an already compressed photo
    <img
      src={src}
      alt={alt}
      width={48}
      height={48}
      loading="lazy"
      decoding="async"
      className="size-full object-cover"
      onError={() => setFailed(src)}
    />
  ) : null;

  return (
    <span
      className={cn(
        "flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted text-muted-foreground",
        className,
      )}
      data-testid="product-thumb"
      data-has-image={src ? "true" : "false"}
    >
      {src && picture ? (
        zoomable ? (
          <>
            <button
              type="button"
              onClick={() => setOpen(true)}
              aria-label={alt ? `ดูรูปใหญ่ของ ${alt}` : "ดูรูปใหญ่"}
              className="size-full cursor-zoom-in outline-none focus-visible:ring-2 focus-visible:ring-ring"
              data-testid="product-thumb-open"
            >
              {picture}
            </button>
            <Dialog open={open} onOpenChange={setOpen}>
              <DialogContent
                className="sm:max-w-xl"
                data-testid="product-photo-dialog"
              >
                <DialogTitle className="pr-16">
                  {alt || "รูปสินค้า"}
                </DialogTitle>
                <DialogDescription className="sr-only">
                  รูปสินค้าขนาดใหญ่
                </DialogDescription>
                {/* eslint-disable-next-line @next/next/no-img-element -- the same presigned link as the thumbnail, already in the browser cache */}
                <img
                  src={src}
                  alt={alt}
                  width={800}
                  height={800}
                  className="mx-auto h-auto max-h-[70vh] w-auto max-w-full rounded-lg object-contain"
                  data-testid="product-photo-large"
                />
              </DialogContent>
            </Dialog>
          </>
        ) : (
          picture
        )
      ) : (
        <PackageIcon className="size-1/2" aria-hidden="true" />
      )}
    </span>
  );
}
