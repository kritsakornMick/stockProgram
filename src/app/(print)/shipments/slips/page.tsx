import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";

import { EmptyState } from "@/components/empty-state";
import { LinkButton } from "@/components/link-button";
import { PrintButton } from "@/components/print-button";
import { Skeleton } from "@/components/ui/skeleton";
import { SlipSheet } from "@/features/shipments/components/slip-sheet";
import {
  MAX_SLIPS,
  loadSlips,
  parseSlipIds,
  type SlipSelection,
} from "@/features/shipments/slip-queries";
import { dateParam, one, uuidParam } from "@/lib/search-params";
import { PackageIcon } from "lucide-react";

export const metadata: Metadata = {
  title: "พิมพ์ใบปะหน้า · Pinnacle Express",
};

// Shipment slips with a QR of the issue number, four to an A4 page. Either the chosen shipments
// (?id=...&id=...) or every waiting shipment (?scope=pending), optionally of one customer
// (?customer=) and a creation-date range (?from=&to=, Bangkok dates).
async function Slips({
  searchParams,
}: {
  searchParams: PageProps<"/shipments/slips">["searchParams"];
}) {
  await connection();
  const params = await searchParams;
  const ids = parseSlipIds(params.id, params.ids);
  const from = dateParam(params.from, "");
  const to = dateParam(params.to, "");
  // Nothing chosen prints nothing: only scope=pending means "every waiting shipment".
  const selection: SlipSelection =
    one(params.scope) === "pending"
      ? {
          kind: "pending",
          customerId: uuidParam(params.customer) || null,
          from: from || null,
          to: to || null,
        }
      : { kind: "ids", ids };
  const back = one(params.back).startsWith("/shipments")
    ? one(params.back)
    : "/shipments";
  const loaded = await loadSlips(selection);

  return (
    <>
      <div className="no-print sticky top-0 z-10 flex flex-wrap items-center gap-3 border-b border-border bg-card p-3">
        <LinkButton href={back} variant="secondary">
          กลับ
        </LinkButton>
        <span className="text-base font-semibold" data-testid="slip-count">
          {(loaded?.slips.length ?? 0).toLocaleString("th-TH")} ใบ
        </span>
        <span className="text-[14px] text-muted-foreground">
          พิมพ์ 4 ใบต่อกระดาษ A4 (ขนาดใบละ A6) ตัดตามเส้นประ
        </span>
        {loaded?.truncated ? (
          <span className="text-[14px] font-semibold text-danger">
            พิมพ์ได้ครั้งละ {MAX_SLIPS} ใบ
            ที่เหลือให้เลือกช่วงวันที่แล้วพิมพ์ใหม่
          </span>
        ) : null}
        <PrintButton />
      </div>
      {!loaded ? (
        <EmptyState
          icon={PackageIcon}
          tone="error"
          title="โหลดรายการส่งไม่สำเร็จ กรุณาลองใหม่อีกครั้ง"
        />
      ) : loaded.slips.length === 0 ? (
        <EmptyState
          icon={PackageIcon}
          title="ไม่มีรายการรอส่งตามที่เลือก"
          description="ใบปะหน้าพิมพ์ได้เฉพาะรายการ รอส่ง หรือ ส่งแล้ว"
          className="m-4"
        />
      ) : (
        <SlipSheet slips={loaded.slips} />
      )}
    </>
  );
}

export default function SlipsPage(props: PageProps<"/shipments/slips">) {
  return (
    <Suspense fallback={<Skeleton className="m-4 h-96 w-full max-w-3xl" />}>
      <Slips searchParams={props.searchParams} />
    </Suspense>
  );
}
