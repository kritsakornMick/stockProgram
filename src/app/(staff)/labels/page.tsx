import {
  MapPinIcon,
  PackageIcon,
  TagsIcon,
  type LucideIcon,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { PageHeader } from "@/components/page-header";
import { requireRole } from "@/lib/auth";
import { getFeatures } from "@/lib/features.server";

export const metadata: Metadata = { title: "พิมพ์ QR · Pinnacle Express" };

type Card = { href: string; title: string; hint: string; icon: LucideIcon };

// Where the labels are printed from: a product's QR from the product list, a shelf's QR from its
// warehouse, a serial's QR from the serial search.
export default async function LabelsPage() {
  await requireRole(["admin", "staff"]);
  const features = await getFeatures();
  const cards: Card[] = [
    {
      href: "/products",
      title: "ฉลากสินค้า",
      hint: "เลือกสินค้าในรายการ แล้วกด พิมพ์ฉลาก",
      icon: PackageIcon,
    },
    {
      href: "/admin/warehouses",
      title: "ฉลากตำแหน่ง (ชั้นวาง)",
      hint: "เปิดคลังที่ต้องการ แล้วกด พิมพ์ฉลากตำแหน่ง",
      icon: MapPinIcon,
    },
    ...(features.serials
      ? [
          {
            href: "/serials",
            title: "ฉลาก Serial",
            hint: "ค้นหา Serial แล้วกด พิมพ์ฉลาก",
            icon: TagsIcon,
          },
        ]
      : []),
  ];
  return (
    <>
      <PageHeader title="พิมพ์ QR" />
      <div className="grid gap-4 md:grid-cols-3">
        {cards.map((card) => (
          <Link
            key={card.href}
            href={card.href}
            className="flex flex-col gap-2 rounded-xl border border-border bg-card p-5 hover:border-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            <card.icon className="size-7 text-info" aria-hidden="true" />
            <span className="text-lg font-semibold">{card.title}</span>
            <span className="text-base text-muted-foreground">{card.hint}</span>
          </Link>
        ))}
      </div>
    </>
  );
}
