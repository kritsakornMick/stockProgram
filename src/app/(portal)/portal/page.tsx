import { CalendarXIcon, CloudOffIcon, RotateCcwIcon } from "lucide-react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense, type ReactNode } from "react";

import { EmptyState } from "@/components/empty-state";
import { LinkButton } from "@/components/link-button";
import { PortalHomeSkeleton } from "@/features/portal/components/portal-skeleton";
import { PortalView } from "@/features/portal/components/portal-view";
import { loadPortalCustomerName } from "@/features/portal/customer";
import { portalDefaultRange } from "@/features/portal/dates";
import { loadPortalData } from "@/features/portal/queries";
import {
  PORTAL_TABS,
  portalParamsSchema,
  type PortalParams,
} from "@/features/portal/types";
import { createGuardedClient, requireRole } from "@/lib/auth";
import { getFeatures } from "@/lib/features.server";
import { logger } from "@/lib/logger";
import {
  dateParam,
  oneOf,
  textParam,
  type RawParams,
} from "@/lib/search-params";

export const metadata: Metadata = {
  title: "ภาพรวมของฉัน · Pinnacle Express",
};

function paramsOf(raw: RawParams, now: Date): PortalParams | null {
  const defaults = portalDefaultRange(now);
  const parsed = portalParamsSchema.safeParse({
    tab: oneOf(raw.tab, PORTAL_TABS, "stock"),
    q: textParam(raw.q, 100),
    from: dateParam(raw.from, defaults.from),
    to: dateParam(raw.to, defaults.to),
  });
  return parsed.success ? parsed.data : null;
}

// The heading stays on screen when the page can only show a problem.
function PortalProblem({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col gap-5">
      <h1 className="text-[24px] leading-tight font-bold md:text-[30px]">
        ภาพรวมสต็อกของฉัน
      </h1>
      {children}
    </div>
  );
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
  const params = paramsOf(raw, now);
  if (!params) {
    const tab = oneOf(raw.tab, PORTAL_TABS, "stock");
    return (
      <PortalProblem>
        <EmptyState
          icon={CalendarXIcon}
          title="ช่วงวันที่ไม่ถูกต้อง"
          description="วันเริ่มต้องไม่เกินวันสิ้นสุด และช่วงวันที่ต้องไม่เกิน 366 วัน"
          action={
            <LinkButton
              href={`/portal?tab=${tab}`}
              variant="secondary"
              prefetch={false}
            >
              <RotateCcwIcon aria-hidden="true" />
              กลับไปช่วง 30 วันล่าสุด
            </LinkButton>
          }
        />
      </PortalProblem>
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
    const query = new URLSearchParams({
      tab: params.tab,
      ...(params.q ? { q: params.q } : {}),
      ...(params.tab !== "stock" ? { from: params.from, to: params.to } : {}),
    });
    return (
      <PortalProblem>
        <EmptyState
          icon={CloudOffIcon}
          tone="error"
          title="โหลดข้อมูลไม่สำเร็จ"
          description="อาจเป็นเพราะการเชื่อมต่อขัดข้องชั่วคราว กรุณาลองใหม่อีกครั้ง หากยังไม่ได้ กรุณาติดต่อ Pinnacle Express"
          action={
            <LinkButton href={`/portal?${query}`} prefetch={false}>
              <RotateCcwIcon aria-hidden="true" />
              ลองใหม่
            </LinkButton>
          }
        />
      </PortalProblem>
    );
  }
  const [features, user, customerName] = await Promise.all([
    getFeatures(),
    requireRole(["customer"]),
    loadPortalCustomerName(),
  ]);
  return (
    <PortalView
      initialData={loaded.data}
      nowIso={now.toISOString()}
      showOrders={features.orders}
      showConsumers={features.consumers}
      customerName={customerName}
      userName={user.fullName}
      attentionOnly={params.tab === "stock" && raw.expiry === "soon"}
    />
  );
}

export default function PortalHomePage(props: PageProps<"/portal">) {
  return (
    <Suspense fallback={<PortalHomeSkeleton />}>
      <Portal searchParams={props.searchParams} />
    </Suspense>
  );
}
