"use client";

import { MenuIcon, XIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";

import { useHydrated } from "@/components/use-hydrated";
import { staffNavItems } from "@/components/nav-items";
import type { AppRole } from "@/lib/access";
import { cn } from "@/lib/utils";

function matches(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

// The item with the longest matching path is the active one, so /stock/adjust highlights
// "ปรับยอด" and not "สต็อก" as well.
function activeHref(pathname: string, hrefs: string[]): string | undefined {
  return hrefs
    .filter((href) => matches(pathname, href))
    .sort((a, b) => b.length - a.length)[0];
}

// Sidebar list for desktop (DESIGN §5.1): the active item has amber text, a charcoal-light
// background and a 3px amber bar on the left.
export function SidebarNav({ role }: { role: AppRole }) {
  const pathname = usePathname();
  const items = staffNavItems(role);
  const current = activeHref(
    pathname,
    items.map((item) => item.href),
  );
  return (
    <nav aria-label="เมนูหลัก" className="flex flex-col gap-1 px-3">
      {items.map(({ href, label, icon: Icon }) => {
        const active = href === current;
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "relative flex min-h-11 items-center gap-3 rounded-md px-3 text-base font-medium outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring",
              active
                ? "bg-sidebar-accent text-sidebar-accent-foreground before:absolute before:inset-y-0 before:left-0 before:w-[3px] before:rounded-l-md before:bg-primary"
                : "text-sidebar-foreground hover:bg-sidebar-accent/60",
            )}
          >
            <Icon className="size-5 shrink-0" aria-hidden="true" />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}

// Phone navigation: the primary items plus a "เมนู" button that opens an inline panel with
// everything else and the extra slot (sign out). No modal.
export function BottomNav({
  role,
  menuFooter,
}: {
  role: AppRole;
  menuFooter: ReactNode;
}) {
  const items = staffNavItems(role);
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const hydrated = useHydrated();
  const primary = items.filter((item) => item.primary);
  const current = activeHref(
    pathname,
    items.map((item) => item.href),
  );

  return (
    <div className="fixed inset-x-0 bottom-0 z-40 lg:hidden">
      {open ? (
        <div
          id="mobile-menu"
          className="flex flex-col gap-1 border-t border-sidebar-border bg-sidebar p-3 text-sidebar-foreground"
        >
          {items.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              onClick={() => setOpen(false)}
              className={cn(
                "flex min-h-12 items-center gap-3 rounded-md px-3 text-base font-medium",
                href === current
                  ? "bg-sidebar-accent text-sidebar-accent-foreground"
                  : "hover:bg-sidebar-accent/60",
              )}
            >
              <Icon className="size-5" aria-hidden="true" />
              {label}
            </Link>
          ))}
          <div className="mt-1 border-t border-sidebar-border pt-2">
            {menuFooter}
          </div>
        </div>
      ) : null}
      <nav
        aria-label="เมนูมือถือ"
        className="flex border-t border-sidebar-border bg-sidebar text-sidebar-foreground"
      >
        {primary.map(({ href, label, icon: Icon }) => {
          const active = href === current;
          return (
            <Link
              key={href}
              href={href}
              onClick={() => setOpen(false)}
              aria-current={active ? "page" : undefined}
              className={cn(
                "flex min-h-16 flex-1 flex-col items-center justify-center gap-0.5 text-[13px] font-medium",
                active && "text-sidebar-accent-foreground",
              )}
            >
              <Icon className="size-6" aria-hidden="true" />
              {label}
            </Link>
          );
        })}
        <button
          type="button"
          disabled={!hydrated}
          aria-expanded={open}
          aria-controls="mobile-menu"
          onClick={() => setOpen((value) => !value)}
          className="flex min-h-16 flex-1 flex-col items-center justify-center gap-0.5 text-[13px] font-medium"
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
