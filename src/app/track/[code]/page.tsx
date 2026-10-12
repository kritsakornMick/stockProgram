import { PackageSearchIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";

import { Skeleton } from "@/components/ui/skeleton";
import { OrderTimeline } from "@/features/orders/components/order-timeline";
import { lookupTracking } from "@/features/tracking/lookup";
import { carrierLabel, carrierTrackingUrl } from "@/lib/carriers";
import { cn } from "@/lib/utils";

export const metadata: Metadata = {
  title: "ติดตามพัสดุ · Pinnacle Express",
  robots: { index: false, follow: false },
};

function NotFound() {
  return (
    <div
      className="flex flex-col items-center gap-3 rounded-xl border border-border p-6 text-center"
      data-testid="track-not-found"
    >
      <PackageSearchIcon
        className="size-8 text-muted-foreground"
        aria-hidden="true"
      />
      <p className="text-lg font-semibold">ไม่พบข้อมูลพัสดุ</p>
      <p className="text-base text-muted-foreground">
        กรุณาตรวจสอบรหัสติดตามพัสดุอีกครั้ง
      </p>
      <Link
        href="/track"
        className="text-base font-semibold text-info underline"
      >
        ลองใหม่
      </Link>
    </div>
  );
}

const HEADLINE = {
  pending: "ร้านค้ารับออเดอร์แล้ว",
  picking: "กำลังเตรียมสินค้า",
  packed: "แพ็กสินค้าแล้ว รอส่งมอบให้ขนส่ง",
  shipped: "ส่งสินค้าให้ขนส่งแล้ว",
  cancelled: "ออเดอร์นี้ถูกยกเลิก",
} as const;

// The result page. Every case that has nothing to show (a malformed code, an unknown code, tracking
// switched off) renders the same "not found" box. The rate limit sits in front, in the proxy.
async function Result({
  params,
}: {
  params: PageProps<"/track/[code]">["params"];
}) {
  await connection();
  const { code } = await params;
  const info = await lookupTracking(code.slice(0, 40));
  if (!info) return <NotFound />;
  const carrierUrl = carrierTrackingUrl(info.carrier, info.carrierTrackingNo);

  return (
    <div
      className="flex flex-col gap-6"
      data-testid="track-result"
      data-status={info.status}
    >
      <div className="flex flex-col gap-1">
        <p className="text-[13px] font-medium text-muted-foreground">ร้านค้า</p>
        <h1 className="text-[28px] font-bold" data-testid="track-merchant">
          {info.merchantName}
        </h1>
        <p className="text-base">
          ผู้รับ:{" "}
          <span data-testid="track-recipient">{info.recipientMasked}</span>
        </p>
        <p
          className={cn(
            "mt-2 text-xl font-semibold text-primary",
            info.status === "cancelled" && "text-danger-soft-foreground",
          )}
          data-testid="track-headline"
        >
          {HEADLINE[info.status]}
        </p>
      </div>

      <OrderTimeline input={info} />

      {info.carrier ? (
        <section className="flex flex-col gap-1 rounded-xl border border-l-4 border-border border-l-primary p-4">
          <h2 className="text-lg font-semibold">ขนส่ง</h2>
          <p className="text-base" data-testid="track-carrier">
            {carrierLabel(info.carrier, info.carrierOther)}
          </p>
          {info.carrierTrackingNo ? (
            <p className="text-base">
              เลขพัสดุ{" "}
              <span className="font-mono font-semibold" data-testid="track-no">
                {info.carrierTrackingNo}
              </span>
            </p>
          ) : null}
          {carrierUrl ? (
            <a
              href={carrierUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-1 inline-flex min-h-11 items-center text-base font-semibold text-info underline"
              data-testid="track-carrier-link"
            >
              ดูสถานะที่เว็บไซต์ขนส่ง
            </a>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

export default function TrackResultPage(props: PageProps<"/track/[code]">) {
  return (
    <Suspense fallback={<Skeleton className="h-80 w-full" />}>
      <Result params={props.params} />
    </Suspense>
  );
}
