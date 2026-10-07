import { CircleCheckIcon, TriangleAlertIcon } from "lucide-react";
import { Suspense } from "react";

import { Card, CardContent } from "@/components/ui/card";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";

async function DatabaseStatus() {
  const supabase = await createClient();
  const { error } = await supabase.rpc("app_health");

  if (error) {
    logger.error("home.app_health_failed", error);
    return (
      <p
        role="status"
        className="flex items-center gap-2 text-base font-medium text-danger-soft-foreground"
      >
        <TriangleAlertIcon className="size-5 shrink-0" aria-hidden />
        เชื่อมต่อฐานข้อมูลไม่สำเร็จ กรุณาลองใหม่อีกครั้ง
      </p>
    );
  }

  return (
    <p
      role="status"
      className="flex items-center gap-2 text-base font-medium text-success-soft-foreground"
    >
      <CircleCheckIcon className="size-5 shrink-0" aria-hidden />
      เชื่อมต่อฐานข้อมูลสำเร็จ
    </p>
  );
}

function DatabaseStatusSkeleton() {
  return (
    <p role="status" className="text-base text-muted-foreground">
      กำลังตรวจสอบการเชื่อมต่อฐานข้อมูล…
    </p>
  );
}

export default function Home() {
  return (
    <main className="mx-auto w-full max-w-3xl p-4 md:p-6">
      <Card>
        <CardContent className="flex flex-col gap-3 py-1 md:px-5">
          <h1 className="text-[28px] font-bold">Pinnacle Express</h1>
          <p className="text-lg text-muted-foreground">ระบบคลังสินค้า</p>
          <Suspense fallback={<DatabaseStatusSkeleton />}>
            <DatabaseStatus />
          </Suspense>
        </CardContent>
      </Card>
    </main>
  );
}
