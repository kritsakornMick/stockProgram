import { ExternalLinkIcon } from "lucide-react";

import { CarrierMark } from "@/components/carrier-mark";
import { CopyButton } from "@/components/copy-button";
import { carrierLabel, carrierTrackingUrl } from "@/lib/carriers";
import { cn } from "@/lib/utils";

// The carrier's public tracking page for a number, as a small icon link (opens in a new tab). Its
// name says where it goes.
export function CarrierLink({
  carrier,
  trackingNo,
  testId,
  className,
}: {
  carrier: string | null;
  trackingNo: string | null;
  testId?: string;
  className?: string;
}) {
  const link = carrierTrackingUrl(carrier, trackingNo);
  if (!link || !trackingNo) return null;
  return (
    <a
      href={link}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`ติดตามพัสดุ ${trackingNo} ที่เว็บ ${carrierLabel(carrier)} (เปิดแท็บใหม่)`}
      title="ติดตามพัสดุที่เว็บขนส่ง"
      data-testid={testId}
      className={cn(
        "inline-flex size-11 shrink-0 items-center justify-center rounded-full text-primary-hover outline-none hover:bg-primary-soft focus-visible:ring-2 focus-visible:ring-ring md:size-8",
        className,
      )}
    >
      <ExternalLinkIcon className="size-4" aria-hidden="true" />
    </a>
  );
}

// The carrier and the tracking number of a shipment in a list: the number in mono with a copy
// button and, when the carrier has a public tracking page, a link to it.
export function TrackingNumber({
  carrier,
  trackingNo,
  linkTestId,
  className,
}: {
  carrier: string | null;
  trackingNo: string | null;
  linkTestId?: string;
  className?: string;
}) {
  if (!carrier && !trackingNo) {
    return (
      <span className={cn("text-[14px] text-muted-foreground", className)}>
        ยังไม่มีเลขพัสดุ
      </span>
    );
  }
  return (
    <span className={cn("flex min-w-0 flex-col", className)}>
      <CarrierMark code={carrier} className="text-[14px]" />
      {trackingNo ? (
        <span className="-my-1.5 flex min-w-0 items-center gap-0.5 md:my-0">
          <span
            className="truncate font-mono text-[13px] font-semibold"
            title={trackingNo}
          >
            {trackingNo}
          </span>
          <CopyButton value={trackingNo} label={`เลขพัสดุ ${trackingNo}`} />
          <CarrierLink
            carrier={carrier}
            trackingNo={trackingNo}
            testId={linkTestId}
          />
        </span>
      ) : (
        <span className="text-[13px] text-muted-foreground">
          ยังไม่มีเลขพัสดุ
        </span>
      )}
    </span>
  );
}
