import { BoxesIcon } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";

import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { SimpleDashboard } from "@/features/dashboard/components/simple-dashboard";
import { loadSimpleDashboard } from "@/features/dashboard/simple-queries";
import { createGuardedClient } from "@/lib/auth";
import { logger } from "@/lib/logger";

export const metadata: Metadata = {
  title: "แดชบอร์ด · Pinnacle Express",
};

async function Dashboard() {
  const supabase = await createGuardedClient(["admin", "staff"]);
  const data = await loadSimpleDashboard(supabase);
  if (!data) {
    logger.error(
      "dashboard.page_failed",
      new Error("a dashboard query failed"),
    );
    return (
      <EmptyState
        icon={BoxesIcon}
        title="โหลดแดชบอร์ดไม่สำเร็จ กรุณาลองใหม่อีกครั้ง"
      />
    );
  }
  return <SimpleDashboard initialData={data} />;
}

function DashboardSkeleton() {
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {Array.from({ length: 3 }, (_, index) => (
          <Skeleton key={index} className="h-32 w-full" />
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Skeleton className="h-96 w-full" />
        <Skeleton className="h-96 w-full" />
      </div>
      <Skeleton className="h-80 w-full" />
    </div>
  );
}

export default function DashboardPage() {
  return (
    <>
      <PageHeader title="แดชบอร์ด" />
      <Suspense fallback={<DashboardSkeleton />}>
        <Dashboard />
      </Suspense>
    </>
  );
}
