import {
  ArrowRightLeftIcon,
  BarChart3Icon,
  BoxesIcon,
  InboxIcon,
  LayoutDashboardIcon,
  PackageIcon,
  SettingsIcon,
  SlidersHorizontalIcon,
  StoreIcon,
  TruckIcon,
  UsersIcon,
  WarehouseIcon,
  type LucideIcon,
} from "lucide-react";

import type { AppRole } from "@/lib/access";

export type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  // Shown on the mobile bottom bar (the rest live under "เมนู").
  primary?: boolean;
};

const STAFF_ITEMS: NavItem[] = [
  { href: "/dashboard", label: "แดชบอร์ด", icon: LayoutDashboardIcon },
  { href: "/receiving", label: "รับสินค้า", icon: InboxIcon, primary: true },
  { href: "/issues", label: "เบิก/ส่งออก", icon: TruckIcon, primary: true },
  { href: "/stock", label: "สต็อก", icon: BoxesIcon, primary: true },
  {
    href: "/scan/move",
    label: "ย้าย",
    icon: ArrowRightLeftIcon,
    primary: true,
  },
  { href: "/stock/adjust", label: "ปรับยอด", icon: SlidersHorizontalIcon },
  { href: "/products", label: "สินค้า", icon: PackageIcon },
  { href: "/reports/client", label: "รายงาน", icon: BarChart3Icon },
];

const ADMIN_ITEMS: NavItem[] = [
  { href: "/admin/users", label: "ผู้ใช้", icon: UsersIcon },
  { href: "/admin/customers", label: "เจ้าของสินค้า", icon: StoreIcon },
  { href: "/admin/warehouses", label: "คลังสินค้า", icon: WarehouseIcon },
  { href: "/admin/settings", label: "ตั้งค่า", icon: SettingsIcon },
];

export function staffNavItems(role: AppRole): NavItem[] {
  return role === "admin" ? [...STAFF_ITEMS, ...ADMIN_ITEMS] : STAFF_ITEMS;
}
