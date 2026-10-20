"use client";
import { AlertTriangleIcon } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
export function ConsumerErrorState({ retry }: { retry: () => void }) {
  return (
    <EmptyState
      icon={AlertTriangleIcon}
      tone="error"
      title="โหลดฐานข้อมูลผู้บริโภคไม่สำเร็จ"
      description="กรุณาลองโหลดอีกครั้ง"
      action={<Button onClick={retry}>ลองอีกครั้ง</Button>}
    />
  );
}
