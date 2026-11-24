import {
  ArrowLeftRightIcon,
  BarChart3Icon,
  BoxesIcon,
  ClipboardCheckIcon,
  ClipboardListIcon,
  HistoryIcon,
  ReceiptTextIcon,
  InboxIcon,
  LayoutDashboardIcon,
  PackageIcon,
  PrinterIcon,
  ScanLineIcon,
  SettingsIcon,
  ShoppingCartIcon,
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

// The staff navigation of the simple SKU flow (docs/DESIGN.md v2.4): Dashboard, สินค้า, รับสินค้า,
// ส่งของออก, สต็อกคงเหลือ, รายงาน, and one "เพิ่มเติม" menu. The logo links to the dashboard too, and
// the dashboard is also the first item of the list.
// What the simple flow does not use is hidden: it is not in the menu (its pages stay in the code and
// can be opened by address). The larger features come back in "เพิ่มเติม" when an admin switches
// them on under ตั้งค่า.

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
    href: "/dashboard",
    label: "Dashboard",
    icon: LayoutDashboardIcon,
    prefixes: ["/dashboard"],
  },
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
    prefixes: ["/receiving"],
  },
  {
    href: "/shipments",
    label: "ส่งของออก",
    icon: TruckIcon,
    prefixes: ["/shipments"],
  },
  {
    href: "/stock",
    label: "สต็อกคงเหลือ",
    icon: BoxesIcon,
    prefixes: ["/stock"],
  },
  {
    href: "/reports",
    label: "รายงาน",
    icon: BarChart3Icon,
    prefixes: ["/reports"],
  },
];

// Staff see the larger features that are switched on; the admin items are for admins only.
const MORE: NavItem[] = [
  {
    href: "/receiving",
    label: "ใบรับสินค้า (ตาม Invoice)",
    icon: ClipboardListIcon,
    prefixes: ["/receiving"],
    feature: "invoiceReceiving",
  },
  {
    href: "/orders",
    label: "ออเดอร์",
    icon: ShoppingCartIcon,
    prefixes: ["/orders", "/pack", "/ship", "/returns", "/issues"],
    feature: "orders",
  },
  {
    href: "/counts",
    label: "นับสต็อก",
    icon: ClipboardCheckIcon,
    prefixes: ["/counts"],
    feature: "counts",
  },
  {
    href: "/serials",
    label: "Serial",
    icon: TagsIcon,
    prefixes: ["/serials"],
    feature: "serials",
  },
  {
    href: "/scan/move",
    label: "ย้ายสต็อก",
    icon: ArrowLeftRightIcon,
    prefixes: ["/scan/move"],
    feature: "advancedTools",
  },
  {
    href: "/scan",
    label: "สแกนค้นหา",
    icon: ScanLineIcon,
    prefixes: ["/scan"],
    feature: "advancedTools",
  },
  {
    href: "/labels",
    label: "พิมพ์ป้าย QR",
    icon: PrinterIcon,
    prefixes: ["/labels"],
    feature: "advancedTools",
  },
  {
    href: "/stock/import",
    label: "นำเข้าสต็อกจากไฟล์",
    icon: UploadIcon,
    prefixes: ["/stock/import"],
    feature: "advancedTools",
  },
];

const ADMIN: NavItem[] = [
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
    href: "/admin/settings",
    label: "ตั้งค่า",
    icon: SettingsIcon,
    prefixes: ["/admin/settings"],
  },
  {
    href: "/admin/audit",
    label: "ประวัติการแก้ไข",
    icon: HistoryIcon,
    prefixes: ["/admin/audit"],
  },
  {
    href: "/admin/warehouses",
    label: "จัดการคลัง",
    icon: WarehouseIcon,
    prefixes: ["/admin/warehouses"],
    feature: "advancedTools",
  },
  {
    href: "/admin/billing",
    label: "ค่าบริการ",
    icon: ReceiptTextIcon,
    prefixes: ["/admin/billing"],
    feature: "billing",
  },
];

// The menu for a role and the feature switches. Admin items appear only for admins; an item that
// needs a switched-off feature is not in the menu.
export function buildStaffNav(
  role: AppRole,
  features: Features,
  consumerAccess = false,
): StaffNav {
  const visible = (item: NavItem) =>
    item.feature === undefined || features[item.feature];
  return {
    main: MAIN.filter(visible),
    more: [
      ...MORE,
      ...(features.consumers && (role === "admin" || consumerAccess)
        ? [
            {
              href: "/consumers",
              label: "ฐานข้อมูลผู้บริโภค",
              icon: UsersIcon,
              prefixes: ["/consumers"],
            },
          ]
        : []),
      ...(role === "admin" ? ADMIN : []),
    ].filter(visible),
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
