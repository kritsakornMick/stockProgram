import { PackageIcon } from "lucide-react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";

import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { PortalView } from "@/features/portal/components/portal-view";
import { loadPortalData } from "@/features/portal/queries";
import {
  PORTAL_TABS,
  portalParamsSchema,
  type PortalParams,
} from "@/features/portal/types";
import { createGuardedClient } from "@/lib/auth";
import { logger } from "@/lib/logger";
import { bangkokDateString, formatYmd, parseYmd } from "@/lib/report-dates";
import {
  dateParam,
  oneOf,
  textParam,
  type RawParams,
} from "@/lib/search-params";

export const metadata: Metadata = {
  title: "ภาพรวมของฉัน · Pinnacle Express",
};

function daysAgo(today: string, days: number): string {
  const ymd = parseYmd(today);
  if (!ymd) return today;
  const date = new Date(Date.UTC(ymd.year, ymd.month - 1, ymd.day - days));
  return formatYmd({
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  });
}

function paramsOf(raw: RawParams, today: string): PortalParams | null {
  const parsed = portalParamsSchema.safeParse({
    tab: oneOf(raw.tab, PORTAL_TABS, "stock"),
    q: textParam(raw.q, 100),
    from: dateParam(raw.from, daysAgo(today, 30)),
    to: dateParam(raw.to, today),
    kind: oneOf(raw.kind, ["all", "receive", "issue"] as const, "all"),
    activity: textParam(raw.activity, 200),
  });
  return parsed.success ? parsed.data : null;
}

// The brand owner's own live dashboard (docs/phase-3 B4). Read only. Row-level security and the
// portal_* functions limit everything to the caller's customer.
async function Portal({
  searchParams,
}: {
  searchParams: PageProps<"/portal">["searchParams"];
}) {
  // "Today" and the default date range depend on the current time.
  await connection();
  const raw = await searchParams;
  const now = new Date();
  const params = paramsOf(raw, bangkokDateString(now));
  if (!params) {
    return (
      <EmptyState
        icon={PackageIcon}
        title="ช่วงวันที่ไม่ถูกต้อง (ต้องไม่เกิน 366 วัน และวันเริ่มต้องไม่เกินวันสิ้นสุด)"
      />
    );
  }
  const supabase = await createGuardedClient(["customer"]);
  const loaded = await loadPortalData(supabase, params);
  if (!loaded.ok && loaded.forbidden) {
    // The user lost access (for example the customer was just deactivated): end the session.
    logger.info("portal.no_access");
    redirect("/auth/denied");
  }
  if (!loaded.ok) {
    logger.error("portal.page_failed", new Error("a portal function failed"));
    return (
      <EmptyState
        icon={PackageIcon}
        title="โหลดข้อมูลไม่สำเร็จ กรุณาลองใหม่อีกครั้ง"
      />
    );
  }
  return <PortalView initialData={loaded.data} nowIso={now.toISOString()} />;
}

export default function PortalHomePage(props: PageProps<"/portal">) {
  return (
    <>
      <PageHeader
        title="ภาพรวมสต็อกของฉัน"
        description="สินค้าที่ฝากไว้กับ Pinnacle Express อัปเดตเองเมื่อมีการรับหรือส่งสินค้า (ดูได้อย่างเดียว)"
      />
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <Portal searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}
