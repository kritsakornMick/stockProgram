import {
  ArrowRightLeftIcon,
  BarChart3Icon,
  BoxesIcon,
  ClipboardListIcon,
  HistoryIcon,
  ReceiptTextIcon,
  InboxIcon,
  PackageIcon,
  PrinterIcon,
  SettingsIcon,
  SlidersHorizontalIcon,
  StoreIcon,
  TagsIcon,
  TruckIcon,
  UploadIcon,
  UsersIcon,
  WarehouseIcon,
  type LucideIcon,
} from "lucide-react";

import type { AppRole } from "@/lib/access";
import type { FeatureKey, Features } from "@/lib/features";

// The staff navigation (docs/DESIGN.md v2.4): exactly six main items, everything else under one
// "เพิ่มเติม" menu. The dashboard is the logo/home link, not an item.

export type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  // A page belongs to the item when its path starts with one of these.
  prefixes: string[];
  // Hidden when this feature is switched off.
  feature?: FeatureKey;
};

export type StaffNav = { main: NavItem[]; more: NavItem[] };

const MAIN: NavItem[] = [
  {
    href: "/products",
    label: "สินค้า",
    icon: PackageIcon,
    prefixes: ["/products"],
  },
  {
    href: "/receiving/quick",
    label: "รับสินค้า",
    icon: InboxIcon,
    prefixes: ["/receiving", "/returns"],
  },
  {
    href: "/orders",
    label: "เบิก/ขาย",
    icon: TruckIcon,
    prefixes: ["/orders", "/issues", "/pack", "/ship"],
  },
  {
    href: "/scan/move",
    label: "โอนย้าย",
    icon: ArrowRightLeftIcon,
    prefixes: ["/scan/move"],
  },
  {
    href: "/stock",
    label: "สต็อกคงเหลือ",
    icon: BoxesIcon,
    prefixes: ["/stock", "/counts"],
  },
  {
    href: "/reports",
    label: "รายงาน",
    icon: BarChart3Icon,
    prefixes: ["/reports"],
  },
];

const MORE: NavItem[] = [
  {
    href: "/receiving",
    label: "ใบรับสินค้า (ตาม Invoice)",
    icon: ClipboardListIcon,
    prefixes: ["/receiving"],
    feature: "invoiceReceiving",
  },
  {
    href: "/stock/adjust",
    label: "ปรับยอด",
    icon: SlidersHorizontalIcon,
    prefixes: ["/stock/adjust"],
  },
  {
    href: "/stock/import",
    label: "นำเข้าไฟล์",
    icon: UploadIcon,
    prefixes: ["/stock/import", "/products/import"],
  },
  {
    href: "/serials",
    label: "Serial",
    icon: TagsIcon,
    prefixes: ["/serials"],
    feature: "serials",
  },
  {
    href: "/labels",
    label: "พิมพ์ QR",
    icon: PrinterIcon,
    prefixes: ["/labels"],
  },
];

const ADMIN: NavItem[] = [
  {
    href: "/admin/settings",
    label: "ตั้งค่า",
    icon: SettingsIcon,
    prefixes: ["/admin/settings"],
  },
  {
    href: "/admin/billing",
    label: "ค่าบริการ",
    icon: ReceiptTextIcon,
    prefixes: ["/admin/billing"],
  },
  {
    href: "/admin/audit",
    label: "ประวัติการแก้ไข",
    icon: HistoryIcon,
    prefixes: ["/admin/audit"],
  },
  {
    href: "/admin/users",
    label: "ผู้ใช้",
    icon: UsersIcon,
    prefixes: ["/admin/users"],
  },
  {
    href: "/admin/customers",
    label: "เจ้าของสินค้า",
    icon: StoreIcon,
    prefixes: ["/admin/customers"],
  },
  {
    href: "/admin/warehouses",
    label: "คลังสินค้า",
    icon: WarehouseIcon,
    prefixes: ["/admin/warehouses"],
  },
];

// The menu for a role and the feature switches. Admin items appear only for admins; an item that
// needs a switched-off feature is not in the menu.
export function buildStaffNav(role: AppRole, features: Features): StaffNav {
  const visible = (item: NavItem) =>
    item.feature === undefined || features[item.feature];
  return {
    main: MAIN.filter(visible),
    more: [...MORE, ...(role === "admin" ? ADMIN : [])].filter(visible),
  };
}

export type ActiveNav = { main: string | null; more: string | null };

// Which item a path belongs to. The longest matching prefix wins, among the main items and the
// "เพิ่มเติม" items together, so /stock/adjust highlights "ปรับยอด" (under เพิ่มเติม) and not
// "สต็อกคงเหลือ". On a tie the main item wins.
export function activeNav(pathname: string, nav: StaffNav): ActiveNav {
  let best: { href: string; length: number; group: "main" | "more" } | null =
    null;
  for (const [group, items] of [
    ["main", nav.main],
    ["more", nav.more],
  ] as const) {
    for (const item of items) {
      for (const prefix of item.prefixes) {
        const matches =
          pathname === prefix || pathname.startsWith(`${prefix}/`);
        if (matches && (!best || prefix.length > best.length)) {
          best = { href: item.href, length: prefix.length, group };
        }
      }
    }
  }
  return {
    main: best?.group === "main" ? best.href : null,
    more: best?.group === "more" ? best.href : null,
  };
}
