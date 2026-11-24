"use client";

import {
  BoxesIcon,
  ChevronDownIcon,
  InboxIcon,
  MenuIcon,
  TruckIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";

import { useFeatures } from "@/components/features-provider";
import { activeNav, buildStaffNav, type NavItem } from "@/components/nav-items";
import { useHydrated } from "@/components/use-hydrated";
import type { AppRole } from "@/lib/access";
import { cn } from "@/lib/utils";

function NavLink({
  item,
  active,
  onNavigate,
  size = "desktop",
}: {
  item: NavItem;
  active: boolean;
  onNavigate?: () => void;
  size?: "desktop" | "mobile";
}) {
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      className={cn(
        "relative flex items-center gap-3 rounded-md px-3 text-base font-medium outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring",
        size === "desktop" ? "min-h-11" : "min-h-12",
        active
          ? "bg-sidebar-accent font-bold text-sidebar-accent-foreground before:absolute before:inset-y-1 before:left-0 before:w-1 before:rounded-sm before:bg-sidebar-primary"
          : "text-sidebar-foreground hover:bg-sidebar-accent",
      )}
    >
      <Icon className="size-5 shrink-0" aria-hidden="true" />
      {item.label}
    </Link>
  );
}

// "เพิ่มเติม": the one menu for everything that is not one of the everyday items. It opens
// inline (no modal) and stays open on a page that belongs to it.
function MoreMenu({
  items,
  activeHref,
  onNavigate,
  size,
}: {
  items: NavItem[];
  activeHref: string | null;
  onNavigate?: () => void;
  size?: "desktop" | "mobile";
}) {
  const [open, setOpen] = useState(false);
  const hydrated = useHydrated();
  if (items.length === 0) return null;
  const expanded = open || activeHref !== null;
  return (
    <div className="flex flex-col gap-1">
      <button
        type="button"
        disabled={!hydrated}
        aria-expanded={expanded}
        aria-controls="more-menu"
        onClick={() => setOpen((value) => !value)}
        className="flex min-h-11 items-center justify-between rounded-md px-3 text-base font-medium text-sidebar-foreground outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-sidebar-ring"
        data-testid="nav-more"
      >
        เพิ่มเติม
        <ChevronDownIcon
          className={cn(
            "size-5 transition-transform",
            expanded && "rotate-180",
          )}
          aria-hidden="true"
        />
      </button>
      {expanded ? (
        <div id="more-menu" className="flex flex-col gap-1 pl-3">
          {items.map((item) => (
            <NavLink
              key={item.href}
              item={item}
              active={item.href === activeHref}
              onNavigate={onNavigate}
              size={size}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

// Sidebar list for desktop (DESIGN v2.1.4): the everyday items (Dashboard first), then "เพิ่มเติม", on the deep teal bar. The
// active item has a lighter teal background, white bold text and a 4px bronze bar on the left.
export function SidebarNav({
  role,
  consumerAccess = false,
}: {
  role: AppRole;
  consumerAccess?: boolean;
}) {
  const pathname = usePathname();
  const features = useFeatures();
  const nav = buildStaffNav(role, features, consumerAccess);
  const active = activeNav(pathname, nav);
  return (
    <nav aria-label="เมนูหลัก" className="flex flex-col gap-1 px-3">
      {nav.main.map((item) => (
        <NavLink
          key={item.href}
          item={item}
          active={item.href === active.main}
        />
      ))}
      <div className="my-2 border-t border-sidebar-border" />
      <MoreMenu items={nav.more} activeHref={active.more} />
    </nav>
  );
}

function isCurrent(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

// Phone navigation (DESIGN v2.4): a bottom bar with รับสินค้า, ส่งของออก, สต็อก and เมนู. The
// bar holds quick actions only, so the main items (Dashboard first) live in the menu panel and the
// bar stays four wide. The panel has the main items, "เพิ่มเติม" and the extra slot (sign out).
export function BottomNav({
  role,
  consumerAccess = false,
  menuFooter,
}: {
  role: AppRole;
  consumerAccess?: boolean;
  menuFooter: ReactNode;
}) {
  const pathname = usePathname();
  const features = useFeatures();
  const nav = buildStaffNav(role, features, consumerAccess);
  const active = activeNav(pathname, nav);
  const [open, setOpen] = useState(false);
  const hydrated = useHydrated();
  const close = () => setOpen(false);

  const actions: {
    href: string;
    match: string;
    label: string;
    icon: LucideIcon;
  }[] = [
    {
      href: "/receiving/quick",
      match: "/receiving",
      label: "รับสินค้า",
      icon: InboxIcon,
    },
    {
      href: "/shipments/new",
      match: "/shipments",
      label: "ส่งของออก",
      icon: TruckIcon,
    },
    { href: "/stock", match: "/stock", label: "สต็อก", icon: BoxesIcon },
  ];

  return (
    <div className="fixed inset-x-0 bottom-0 z-40 lg:hidden">
      {open ? (
        <div
          id="mobile-menu"
          className="flex max-h-[70dvh] flex-col gap-1 overflow-y-auto border-t border-sidebar-border bg-sidebar p-3 text-sidebar-foreground"
        >
          {nav.main.map((item) => (
            <NavLink
              key={item.href}
              item={item}
              active={item.href === active.main}
              onNavigate={close}
              size="mobile"
            />
          ))}
          <div className="my-1 border-t border-sidebar-border" />
          <MoreMenu
            items={nav.more}
            activeHref={active.more}
            onNavigate={close}
            size="mobile"
          />
          <div className="mt-1 border-t border-sidebar-border pt-2">
            {menuFooter}
          </div>
        </div>
      ) : null}
      <nav
        aria-label="เมนูมือถือ"
        className="flex border-t border-nav-border bg-nav pb-[env(safe-area-inset-bottom)] text-nav-foreground"
      >
        {actions.map(({ href, match, label, icon: Icon }) => (
          <Link
            key={href}
            href={href}
            onClick={close}
            aria-current={isCurrent(pathname, match) ? "page" : undefined}
            className={cn(
              "relative flex min-h-16 flex-1 flex-col items-center justify-center gap-0.5 text-[13px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
              isCurrent(pathname, match)
                ? "bg-nav-active font-semibold text-nav-active-foreground before:absolute before:inset-x-4 before:top-0 before:h-[3px] before:rounded-b-sm before:bg-primary"
                : "hover:bg-nav-hover",
            )}
          >
            <Icon className="size-6" aria-hidden="true" />
            {label}
          </Link>
        ))}
        <button
          type="button"
          disabled={!hydrated}
          aria-expanded={open}
          aria-controls="mobile-menu"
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
