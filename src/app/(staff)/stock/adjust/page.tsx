import type { Metadata } from "next";
import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { AdjustForm } from "@/features/stock/components/adjust-form";
import { createGuardedClient, requireRole } from "@/lib/auth";

export const metadata: Metadata = { title: "ปรับยอดสต็อก · Pinnacle Express" };

async function Adjust() {
  const user = await requireRole(["admin", "staff"]);
  const supabase = await createGuardedClient(["admin", "staff"]);
  const { data } = await supabase
    .from("app_settings")
    .select("value")
    .eq("key", "adjust_admin_threshold")
    .maybeSingle();
  const threshold = typeof data?.value === "number" ? data.value : 10;
  return (
    <AdjustForm
      threshold={threshold}
      canExceedThreshold={user.role === "admin" && user.aal === "aal2"}
    />
  );
}

export default function AdjustPage() {
  return (
    <>
      <PageHeader
        title="ปรับยอดสต็อก"
        backHref="/stock"
        backLabel="สต็อก"
        description="เลือกสินค้า ตำแหน่ง และล็อต ใส่จำนวนที่เพิ่มหรือลดพร้อมเหตุผล ทุกการปรับถูกบันทึกในประวัติและแก้ย้อนหลังไม่ได้"
      />
      <Suspense fallback={<Skeleton className="h-96 w-full max-w-2xl" />}>
        <Adjust />
      </Suspense>
    </>
  );
}
