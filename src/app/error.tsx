"use client";

import { Button } from "@/components/ui/button";

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <main className="mx-auto flex max-w-md flex-1 flex-col items-center justify-center gap-4 px-4 py-16 text-center">
      <h1 className="text-2xl font-bold">เปิดหน้านี้ไม่สำเร็จ</h1>
      <p className="text-muted-foreground">
        ระบบอาจกำลังเริ่มทำงานใหม่ รอสักครู่แล้วลองอีกครั้ง
      </p>
      <Button type="button" onClick={reset}>
        ลองอีกครั้ง
      </Button>
    </main>
  );
}
