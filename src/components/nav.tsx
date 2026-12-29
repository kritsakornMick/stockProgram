"use client";

import {
  BarChart3Icon,
  HistoryIcon,
  HomeIcon,
  MenuIcon,
  PackageIcon,
  PackageMinusIcon,
  PackagePlusIcon,
  UsersIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";

import { useHydrated } from "@/components/use-hydrated";
import { cn } from "@/lib/utils";

type Item = { href: string; label: string; icon: LucideIcon };

const HOME: Item = { href: "/", label: "หน้าแรก", icon: HomeIcon };
const PRODUCTS: Item = {
  href: "/products",
  label: "สินค้าและสต็อก",
  icon: PackageIcon,
};
const RECEIVE: Item = {
  href: "/receive",
  label: "รับเข้า",
  icon: PackagePlusIcon,
};
const TAKE_OUT: Item = {
  href: "/take-out",
  label: "เบิกออก",
  icon: PackageMinusIcon,
};
const HISTORY: Item = { href: "/history", label: "ประวัติ", icon: HistoryIcon };
const REPORT: Item = {
  href: "/report",
  label: "รายงานสรุป",
  icon: BarChart3Icon,
};
const USERS: Item = { href: "/users", label: "ผู้ใช้งาน", icon: UsersIcon };

export function menuItems(isAdmin: boolean): Item[] {
  return [
    HOME,
    PRODUCTS,
    RECEIVE,
    TAKE_OUT,
    HISTORY,
    REPORT,
    ...(isAdmin ? [USERS] : []),
  ];
}

function isActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

function MenuLink({ item, onClick }: { item: Item; onClick?: () => void }) {
  const active = isActive(usePathname(), item.href);
  return (
    <Link
      href={item.href}
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={cn(
        "relative flex min-h-12 items-center gap-3 rounded-md px-3 text-base font-medium outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring",
        active
          ? "bg-sidebar-accent font-bold text-sidebar-accent-foreground before:absolute before:inset-y-1 before:left-0 before:w-1 before:rounded-sm before:bg-sidebar-primary"
          : "text-sidebar-foreground hover:bg-sidebar-accent",
      )}
    >
      <item.icon className="size-5 shrink-0" aria-hidden="true" />
      {item.label}
    </Link>
  );
}

export function SideMenu({ isAdmin }: { isAdmin: boolean }) {
  return (
    <nav aria-label="เมนูหลัก" className="flex flex-col gap-1 px-3">
      {menuItems(isAdmin).map((item) => (
        <MenuLink key={item.href} item={item} />
      ))}
    </nav>
  );
}

// Phone: the three everyday jobs stay one tap away; everything else is under "เมนู".
export function BottomBar({
  isAdmin,
  footer,
}: {
  isAdmin: boolean;
  footer: ReactNode;
}) {
  const pathname = usePathname();
  const hydrated = useHydrated();
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <div className="fixed inset-x-0 bottom-0 z-40 lg:hidden">
      {open ? (
        <div
          id="phone-menu"
          className="flex max-h-[75dvh] flex-col gap-1 overflow-y-auto bg-sidebar p-3 text-sidebar-foreground"
        >
          {menuItems(isAdmin).map((item) => (
            <MenuLink key={item.href} item={item} onClick={close} />
          ))}
          <div className="mt-1 border-t border-sidebar-border pt-3">
            {footer}
          </div>
        </div>
      ) : null}
      <nav
        aria-label="เมนูมือถือ"
        className="flex border-t border-nav-border bg-nav pb-[env(safe-area-inset-bottom)] text-nav-foreground"
      >
        {[RECEIVE, TAKE_OUT, PRODUCTS].map((item) => (
          <Link
            key={item.href}
            href={item.href}
            onClick={close}
            aria-current={isActive(pathname, item.href) ? "page" : undefined}
            className={cn(
              "relative flex min-h-16 flex-1 flex-col items-center justify-center gap-0.5 text-[13px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
              isActive(pathname, item.href)
                ? "bg-nav-active font-semibold text-nav-active-foreground before:absolute before:inset-x-4 before:top-0 before:h-[3px] before:rounded-b-sm before:bg-primary"
                : "hover:bg-nav-hover",
            )}
          >
            <item.icon className="size-6" aria-hidden="true" />
            {item === PRODUCTS ? "สต็อก" : item.label}
          </Link>
        ))}
        <button
          type="button"
          disabled={!hydrated}
          aria-expanded={open}
          aria-controls="phone-menu"
          onClick={() => setOpen((value) => !value)}
          className="flex min-h-16 flex-1 flex-col items-center justify-center gap-0.5 text-[13px] font-medium outline-none hover:bg-nav-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        >
          {open ? (
            <XIcon className="size-6" aria-hidden="true" />
          ) : (
            <MenuIcon className="size-6" aria-hidden="true" />
          )}
          {open ? "ปิดเมนู" : "เมนู"}
        </button>
      </nav>
    </div>
  );
}
