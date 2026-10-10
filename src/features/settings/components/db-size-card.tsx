import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  DatabaseIcon,
} from "lucide-react";

import {
  DB_WARNING_PERCENT,
  describeDbSize,
  formatMegabytes,
} from "@/lib/db-size";
import { cn } from "@/lib/utils";

// "ขนาดฐานข้อมูล": how full the free 500 MB is. Icon + Thai text + colour, never colour alone.
export function DbSizeCard({ usedBytes }: { usedBytes: number | null }) {
  if (usedBytes === null) {
    return (
      <section
        className="flex max-w-xl flex-col gap-2"
        data-testid="db-size-card"
      >
        <h2 className="text-[22px] font-semibold">ขนาดฐานข้อมูล</h2>
        <p className="text-base text-danger-soft-foreground">
          อ่านขนาดฐานข้อมูลไม่สำเร็จ กรุณารีเฟรชหน้านี้
        </p>
      </section>
    );
  }

  const reading = describeDbSize(usedBytes);
  const barWidth = Math.min(100, reading.percent);

  return (
    <section
      className="flex max-w-xl flex-col gap-3"
      data-testid="db-size-card"
      data-level={reading.level}
    >
      <h2 className="text-[22px] font-semibold">ขนาดฐานข้อมูล</h2>
      <div className="flex items-center gap-2 text-base">
        <DatabaseIcon className="size-5" aria-hidden="true" />
        <span className="tabular-nums" data-testid="db-size-text">
          {formatMegabytes(reading.usedBytes)} จาก{" "}
          {formatMegabytes(reading.limitBytes)} ({reading.percent}%)
        </span>
      </div>
      <div
        role="progressbar"
        aria-label="ขนาดฐานข้อมูล"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.min(100, reading.percent)}
        className="h-3 w-full overflow-hidden rounded-sm border border-border bg-muted"
      >
        <div
          className={cn(
            "h-full",
            reading.level === "ok" && "bg-success",
            reading.level === "warning" && "bg-primary",
            reading.level === "danger" && "bg-danger",
          )}
          style={{ width: `${barWidth}%` }}
        />
      </div>
      {reading.level === "ok" ? (
        <p className="flex items-center gap-2 text-base text-success-soft-foreground">
          <CheckCircle2Icon className="size-5" aria-hidden="true" />
          ยังเหลือที่ว่างเพียงพอ
        </p>
      ) : (
        <p
          className="flex items-start gap-2 text-base text-warning-soft-foreground"
          data-testid="db-size-warning"
        >
          <AlertTriangleIcon
            className="mt-0.5 size-5 shrink-0"
            aria-hidden="true"
          />
          <span>
            ใช้พื้นที่เกิน {DB_WARNING_PERCENT}% ของที่ฟรีแล้ว
            ควรเตรียมอัปเกรดแพ็กเกจหรือย้ายฐานข้อมูล (ดู docs/portability.md)
          </span>
        </p>
      )}
    </section>
  );
}
