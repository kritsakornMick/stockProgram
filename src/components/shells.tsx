import { LogOutIcon, MinusIcon, PlusIcon, ScanLineIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { BrandLockup } from "@/components/brand-mark";
import { FeaturesProvider } from "@/components/features-provider";
import { NotificationBellLoader } from "@/features/notifications/components/bell-loader";
import { BottomNav, SidebarNav } from "@/components/nav-links";
import { SubmitButton } from "@/components/submit-button";
import type { CurrentUser } from "@/lib/access";
import type { Features } from "@/lib/features";
import { signOutAction } from "@/features/auth/actions";

const ROLE_LABELS = {
  admin: "ผู้ดูแลระบบ",
  staff: "พนักงานคลัง",
  customer: "เจ้าของสินค้า",
} as const;

function SignOutButton({
  variant = "secondary",
  tone = "light",
}: {
  variant?: "secondary" | "ghost";
  // "dark" is for the teal phone menu sheet (DESIGN v2.1.4).
  tone?: "light" | "dark";
}) {
  return (
    <form action={signOutAction}>
      <SubmitButton
        variant={variant}
        size="sm"
        pendingLabel="กำลังออก…"
        className={
          tone === "dark"
            ? "text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-sidebar-ring focus-visible:ring-offset-sidebar"
            : undefined
        }
      >
        <LogOutIcon aria-hidden="true" />
        ออกจากระบบ
      </SubmitButton>
    </form>
  );
}

function UserChip({
  user,
  align = "end",
  tone = "light",
}: {
  user: CurrentUser;
  align?: "start" | "end";
  tone?: "light" | "dark";
}) {
  return (
    <div
      className={`flex min-w-0 flex-col leading-tight ${align === "end" ? "items-end" : "items-start"}`}
    >
      <span
        className={`max-w-[12rem] truncate text-base font-semibold ${tone === "dark" ? "text-sidebar-foreground" : ""}`}
      >
        {user.fullName || user.email}
      </span>
      <span
        className={`text-[13px] ${tone === "dark" ? "text-sidebar-muted" : "text-muted-foreground"}`}
      >
        {ROLE_LABELS[user.role]}
      </span>
    </div>
  );
}

// The three actions every staff page has in its header (docs/phase-3b D6, F5).
function QuickActions() {
  const base =
    "min-h-11 items-center gap-1.5 rounded-full border px-3 text-base font-semibold whitespace-nowrap focus-visible:ring-2 focus-visible:ring-ring";
  return (
    <div className="flex items-center gap-2" data-testid="quick-actions">
      <Link
        href="/scan"
        className={`${base} inline-flex border-border bg-secondary text-secondary-foreground shadow-[0_2px_8px_rgb(26_26_26/0.12)] hover:bg-primary-soft`}
      >
        <ScanLineIcon className="size-5" aria-hidden="true" />
        สแกน
      </Link>
      <Link
        href="/receiving/quick"
        className={`${base} hidden border-border bg-secondary text-secondary-foreground shadow-[0_2px_8px_rgb(26_26_26/0.12)] hover:bg-primary-soft md:inline-flex`}
      >
        <PlusIcon className="size-5" aria-hidden="true" />
        รับสินค้า
      </Link>
      <Link
        href="/issues"
        className={`${base} hidden border-border bg-secondary text-secondary-foreground shadow-[0_2px_8px_rgb(26_26_26/0.12)] hover:bg-primary-soft md:inline-flex`}
      >
        <MinusIcon className="size-5" aria-hidden="true" />
        เบิกสินค้า
      </Link>
    </div>
  );
}

// Staff and admin shell (DESIGN §5.1, v2.1): light sidebar on desktop, white top bar, and a
// light bottom bar on phones. The user comes from requireRole() in the layout.
export function StaffShell({
  user,
  features,
  children,
}: {
  user: CurrentUser;
  features: Features;
  children: ReactNode;
}) {
  return (
    <FeaturesProvider features={features}>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-card focus:px-4 focus:py-3 focus:text-base focus:font-semibold focus:shadow-md"
      >
        ข้ามไปที่เนื้อหา
      </a>
      <div className="min-h-dvh lg:grid lg:grid-cols-[240px_1fr]">
        {/* The grid cell is as tall as the page, so the teal fills the sidebar from top to bottom;
            the aside inside sticks to the viewport (DESIGN v2.1.4). */}
        <div className="hidden bg-sidebar lg:block">
          <aside className="sticky top-0 flex h-dvh flex-col gap-6 overflow-y-auto py-5 text-sidebar-foreground">
            {/* The logo keeps its own colours on a white rounded tile: its teal and grey faces
                would disappear on the dark teal. */}
            <Link
              href="/dashboard"
              aria-label="หน้าแรก (แดชบอร์ด)"
              className="mx-3 rounded-xl bg-card px-3 py-2.5 text-card-foreground outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:ring-offset-2 focus-visible:ring-offset-sidebar"
            >
              <BrandLockup />
            </Link>
            <SidebarNav role={user.role} />
          </aside>
        </div>
        <div className="flex min-w-0 flex-col">
          <header className="flex h-16 items-center justify-between gap-3 border-b border-border bg-card px-4 md:px-6">
            <Link
              href="/dashboard"
              aria-label="หน้าแรก (แดชบอร์ด)"
              className="rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring lg:hidden"
            >
              <BrandLockup />
            </Link>
            <div className="ml-auto flex items-center gap-3 md:gap-4">
              <QuickActions />
              <NotificationBellLoader audience="staff" />
              <div className="hidden md:block">
                <UserChip user={user} />
              </div>
              <div className="hidden lg:block">
                <SignOutButton />
              </div>
            </div>
          </header>
          <main
            id="main"
            className="mx-auto w-full max-w-[1440px] flex-1 p-4 pb-[calc(var(--bottom-bar-h)+1.5rem)] md:p-6 lg:pb-6"
          >
            {children}
          </main>
        </div>
        <BottomNav
          role={user.role}
          menuFooter={
            <div className="flex flex-col gap-2">
              <UserChip user={user} align="start" tone="dark" />
              <SignOutButton variant="ghost" tone="dark" />
            </div>
          }
        />
      </div>
    </FeaturesProvider>
  );
}

// Merchant portal shell (DESIGN §5.3): calmer, a deep teal top bar with the merchant name and
// no sidebar.
export function PortalShell({
  user,
  customerName,
  children,
}: {
  user: CurrentUser;
  customerName: string;
  children: ReactNode;
}) {
  return (
    <div className="min-h-dvh">
      <header className="bg-sidebar text-background">
        <div className="mx-auto flex h-16 max-w-[1200px] items-center justify-between gap-3 px-4 md:px-6">
          <div className="flex min-w-0 items-center gap-4">
            <BrandLockup variant="light" />
            <span className="hidden truncate border-l border-sidebar-border pl-4 text-base font-medium text-sidebar-foreground sm:block">
              {customerName}
            </span>
          </div>
          <div className="flex items-center gap-3">
            <NotificationBellLoader audience="customer" tone="dark" />
            <span className="hidden max-w-[10rem] truncate text-base text-sidebar-foreground md:block">
              {user.fullName || user.email}
            </span>
            <form action={signOutAction}>
              <SubmitButton
                variant="secondary"
                size="sm"
                pendingLabel="กำลังออก…"
              >
                <LogOutIcon aria-hidden="true" />
                ออกจากระบบ
              </SubmitButton>
            </form>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-[1200px] p-4 md:p-6">
        {children}
      </main>
    </div>
  );
}
