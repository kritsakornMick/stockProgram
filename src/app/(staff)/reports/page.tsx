import {
  BarChart3Icon,
  BoxesIcon,
  CalendarClockIcon,
  ClipboardCheckIcon,
  CoinsIcon,
  FileSpreadsheetIcon,
  HistoryIcon,
  HourglassIcon,
  PackageIcon,
  TimerIcon,
  Undo2Icon,
  type LucideIcon,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { requireRole } from "@/lib/auth";

export const metadata: Metadata = { title: "รายงาน · Pinnacle Express" };

type Card = { href: string; title: string; icon: LucideIcon; hint: string };

// The two reports people open every day are big cards; everything else is below
// (docs/phase-3b F10).
const MAIN: Card[] = [
  {
    href: "/reports/sales",
    title: "ยอดขายตามสินค้า",
    icon: CoinsIcon,
    hint: "ขายเท่าไร ต้นทุนเท่าไร กำไรขั้นต้นเท่าไร",
  },
  {
    href: "/reports/valuation",
    title: "สรุปสินค้าคงเหลือ",
    icon: BoxesIcon,
    hint: "จำนวนและมูลค่าสต็อก ณ วันที่เลือก",
  },
];

const OTHER: Card[] = [
  {
    href: "/reports/orders",
    title: "รายงานออเดอร์",
    icon: PackageIcon,
    hint: "ออเดอร์ต่อวันตามสถานะ และจำนวนชิ้นที่ส่ง",
  },
  {
    href: "/reports/sla",
    title: "การส่งทันเวลา (SLA)",
    icon: TimerIcon,
    hint: "ส่งทันกำหนดกี่ % ใช้เวลาเฉลี่ยกี่ชั่วโมง",
  },
  {
    href: "/reports/returns",
    title: "การรับคืน",
    icon: Undo2Icon,
    hint: "รับคืนเพราะอะไร สภาพดีหรือชำรุด อัตราตีกลับ",
  },
  {
    href: "/reports/value-by-activity",
    title: "มูลค่าเบิกออกตามกิจกรรม",
    icon: CoinsIcon,
    hint: "เบิกออกกี่ชิ้น มูลค่าเท่าไร แยกตามกิจกรรม/แคมเปญ",
  },
  {
    href: "/reports/loss-value",
    title: "มูลค่าเสียหาย/สูญหาย",
    icon: CoinsIcon,
    hint: "ชำรุด สูญหาย และนับไม่ตรง",
  },
  {
    href: "/reports/movements",
    title: "การเคลื่อนไหวสต็อก",
    icon: HistoryIcon,
    hint: "ทุกรายการรับ เบิก ย้าย ปรับ",
  },
];

// Stock counts and the dead-stock / expiry views (Phase 5). The count accuracy report is for admins.
const STOCK_HEALTH: Card[] = [
  {
    href: "/reports/aging",
    title: "สินค้าค้างสต็อก (Aging)",
    icon: HourglassIcon,
    hint: "สินค้าอะไรไม่เคลื่อนไหวเกิน 30 / 60 / 90 วัน กินพื้นที่คลัง",
  },
  {
    href: "/reports/expiring",
    title: "สินค้าใกล้หมดอายุ",
    icon: CalendarClockIcon,
    hint: "ล็อตไหนจะหมดอายุภายใน X วัน รวมล็อตที่หมดอายุแล้ว",
  },
];

const ADMIN_REPORTS: Card[] = [
  {
    href: "/reports/count-variance",
    title: "ผลต่างจากการนับสต็อก",
    icon: ClipboardCheckIcon,
    hint: "นับจริงต่างจากในระบบเท่าไร ความแม่นยำของสต็อกกี่ %",
  },
];

const CLIENT: Card[] = [
  {
    href: "/reports/client",
    title: "Stock Movement / Stock Amount",
    icon: FileSpreadsheetIcon,
    hint: "รายงานตามรูปแบบที่ลูกค้ากำหนด",
  },
];

function CardLink({ card, big }: { card: Card; big?: boolean }) {
  return (
    <Link
      href={card.href}
      className={`flex flex-col gap-2 rounded-xl border border-border bg-card p-5 hover:border-primary focus-visible:ring-2 focus-visible:ring-ring ${big ? "min-h-36" : ""}`}
    >
      <card.icon className="size-7 text-info" aria-hidden="true" />
      <span className={big ? "text-xl font-bold" : "text-lg font-semibold"}>
        {card.title}
      </span>
      <span className="text-base text-muted-foreground">{card.hint}</span>
    </Link>
  );
}

// The page shell is static and the sign-in check streams in behind a placeholder: reading the
// session outside <Suspense> blocks the navigation (Next.js "uncached data" warning in dev, and in
// dev the warning badge sat on the first item of the phone bottom bar).
export default function ReportsPage() {
  return (
    <>
      <PageHeader title="รายงาน" />
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <ReportsIndex />
      </Suspense>
    </>
  );
}

async function ReportsIndex() {
  const user = await requireRole(["admin", "staff"]);
  const other = [
    ...OTHER,
    ...STOCK_HEALTH,
    ...(user.role === "admin" ? ADMIN_REPORTS : []),
  ];
  return (
    <div className="flex flex-col gap-8" data-testid="reports-index">
      <section className="grid gap-4 md:grid-cols-2">
        {MAIN.map((card) => (
          <CardLink key={card.href} card={card} big />
        ))}
      </section>
      <section className="flex flex-col gap-3">
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <BarChart3Icon className="size-5" aria-hidden="true" />
          รายงานอื่นๆ
        </h2>
        <div className="grid gap-4 md:grid-cols-3">
          {other.map((card) => (
            <CardLink key={card.href} card={card} />
          ))}
        </div>
      </section>
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">รายงานรูปแบบลูกค้า</h2>
        <div className="grid gap-4 md:grid-cols-3">
          {CLIENT.map((card) => (
            <CardLink key={card.href} card={card} />
          ))}
        </div>
      </section>
    </div>
  );
}
