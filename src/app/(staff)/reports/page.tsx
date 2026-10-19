import {
  BanknoteIcon,
  BoxesIcon,
  CalendarClockIcon,
  CoinsIcon,
  FileSpreadsheetIcon,
  ClipboardCheckIcon,
  HistoryIcon,
  HourglassIcon,
  PackageCheckIcon,
  PackageIcon,
  TimerIcon,
  TrendingUpIcon,
  TruckIcon,
  Undo2Icon,
  type LucideIcon,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { requireRole } from "@/lib/auth";
import type { Features } from "@/lib/features";
import { getFeatures } from "@/lib/features.server";

export const metadata: Metadata = { title: "รายงาน · Pinnacle Express" };

type Card = {
  href: string;
  title: string;
  icon: LucideIcon;
  hint: string;
  // Shown only while this feature switch is on.
  feature?: keyof Features;
  adminOnly?: boolean;
};

// The four reports of the simple flow. The reports of the larger features (orders, stock counts)
// and the extra reports (sales, value, aging, expiring, client format) are listed only while their
// switch is on; with it off their pages answer 404.
const MAIN: Card[] = [
  {
    href: "/reports/shipment-lines",
    title: "รายงานรับ-ส่งสินค้า",
    icon: FileSpreadsheetIcon,
    hint: "สินค้า ล็อต BBD วันที่รับ กิจกรรม และหลักฐานการส่งมอบ",
  },
  {
    href: "/reports/valuation",
    title: "สต็อกคงเหลือ",
    icon: BoxesIcon,
    hint: "จำนวนสินค้าคงเหลือ ณ วันที่เลือก",
  },
  {
    href: "/reports/movements",
    title: "การเคลื่อนไหวสต็อก",
    icon: HistoryIcon,
    hint: "ทุกรายการรับเข้า ส่งออก และปรับยอด",
  },
  {
    href: "/reports/received",
    title: "สินค้าที่รับเข้า",
    icon: PackageCheckIcon,
    hint: "รับสินค้าอะไรเข้ามา เมื่อไร จำนวนเท่าไร",
  },
  {
    href: "/reports/shipments",
    title: "รายการส่งของออก",
    icon: TruckIcon,
    hint: "ส่งให้ใคร ขนส่งอะไร เลขพัสดุ และสถานะ",
  },
];

const FEATURE_REPORTS: Card[] = [
  {
    href: "/reports/orders",
    title: "รายงานออเดอร์",
    icon: PackageIcon,
    hint: "ออเดอร์ต่อวันตามสถานะ และจำนวนชิ้นที่ส่ง",
    feature: "orders",
  },
  {
    href: "/reports/sla",
    title: "การส่งทันเวลา (SLA)",
    icon: TimerIcon,
    hint: "ส่งทันกำหนดกี่ % ใช้เวลาเฉลี่ยกี่ชั่วโมง",
    feature: "orders",
  },
  {
    href: "/reports/returns",
    title: "การรับคืน",
    icon: Undo2Icon,
    hint: "รับคืนเพราะอะไร สภาพดีหรือชำรุด",
    feature: "orders",
  },
  {
    href: "/reports/count-variance",
    title: "ผลต่างจากการนับสต็อก",
    icon: ClipboardCheckIcon,
    hint: "นับจริงต่างจากในระบบเท่าไร",
    feature: "counts",
    adminOnly: true,
  },
  {
    href: "/reports/sales",
    title: "ยอดขาย",
    icon: TrendingUpIcon,
    hint: "ยอดขายตามสินค้าและตามวัน",
    feature: "advancedTools",
  },
  {
    href: "/reports/value-by-activity",
    title: "มูลค่าตามกิจกรรม",
    icon: BanknoteIcon,
    hint: "มูลค่าสินค้าที่เข้าออกในแต่ละกิจกรรม",
    feature: "advancedTools",
  },
  {
    href: "/reports/loss-value",
    title: "มูลค่าสินค้าสูญเสีย",
    icon: CoinsIcon,
    hint: "สินค้าชำรุด สูญหาย หรือนับไม่ตรง มูลค่าเท่าไร",
    feature: "advancedTools",
  },
  {
    href: "/reports/aging",
    title: "สินค้าค้างสต็อก",
    icon: HourglassIcon,
    hint: "สินค้าที่ไม่เคลื่อนไหวมานานแค่ไหน",
    feature: "advancedTools",
  },
  {
    href: "/reports/expiring",
    title: "สินค้าใกล้หมดอายุ",
    icon: CalendarClockIcon,
    hint: "ล็อตที่ใกล้หมดอายุหรือหมดอายุแล้ว",
    feature: "advancedTools",
  },
  {
    href: "/reports/client",
    title: "รายงานรูปแบบลูกค้า",
    icon: FileSpreadsheetIcon,
    hint: "รายงานสต็อกและการเคลื่อนไหวในรูปแบบที่ส่งให้ลูกค้า",
    feature: "advancedTools",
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
// session outside <Suspense> blocks the navigation.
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
  const [user, features] = await Promise.all([
    requireRole(["admin", "staff"]),
    getFeatures(),
  ]);
  const more = FEATURE_REPORTS.filter(
    (card) =>
      (card.feature === undefined || features[card.feature]) &&
      (!card.adminOnly || user.role === "admin"),
  );
  return (
    <div className="flex flex-col gap-8" data-testid="reports-index">
      <section className="grid gap-4 md:grid-cols-2">
        {MAIN.map((card) => (
          <CardLink key={card.href} card={card} big />
        ))}
      </section>
      {more.length > 0 ? (
        <section className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold">รายงานอื่นๆ</h2>
          <div className="grid gap-4 md:grid-cols-3">
            {more.map((card) => (
              <CardLink key={card.href} card={card} />
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
