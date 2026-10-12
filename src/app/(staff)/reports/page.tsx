import {
  BarChart3Icon,
  BoxesIcon,
  CoinsIcon,
  FileSpreadsheetIcon,
  HistoryIcon,
  PackageIcon,
  TimerIcon,
  Undo2Icon,
  type LucideIcon,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { PageHeader } from "@/components/page-header";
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
      className={`flex flex-col gap-2 rounded-xl border border-border bg-card p-5 hover:border-foreground focus-visible:ring-2 focus-visible:ring-ring ${big ? "min-h-36" : ""}`}
    >
      <card.icon className="size-7 text-info" aria-hidden="true" />
      <span className={big ? "text-xl font-bold" : "text-lg font-semibold"}>
        {card.title}
      </span>
      <span className="text-base text-muted-foreground">{card.hint}</span>
    </Link>
  );
}

export default async function ReportsPage() {
  await requireRole(["admin", "staff"]);
  return (
    <>
      <PageHeader title="รายงาน" />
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
            {OTHER.map((card) => (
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
    </>
  );
}
