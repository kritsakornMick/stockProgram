import { CircleUserRoundIcon, LogOutIcon } from "lucide-react";
import Link from "next/link";

import { signOutAction } from "@/actions/account";
import { BrandLockup } from "@/components/brand-mark";
import { BottomBar, SideMenu } from "@/components/nav";
import { SubmitButton } from "@/components/submit-button";
import { requireUser, type CurrentUser } from "@/lib/auth";

function Account({ user }: { user: CurrentUser }) {
  return (
    <div className="flex flex-col gap-2">
      <Link
        href="/account"
        className="flex min-h-11 items-center gap-3 rounded-md px-3 text-sidebar-foreground outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-sidebar-ring"
      >
        <CircleUserRoundIcon className="size-6 shrink-0" aria-hidden="true" />
        <span className="flex min-w-0 flex-col leading-normal">
          <span className="truncate font-semibold">{user.fullName}</span>
          <span className="text-[13px] text-sidebar-muted">
            {user.role === "admin" ? "ผู้ดูแลระบบ" : "พนักงาน"} · บัญชีของฉัน
          </span>
        </span>
      </Link>
      <form action={signOutAction}>
        <SubmitButton
          variant="ghost"
          pendingLabel="กำลังออก…"
          className="w-full justify-start px-3 text-sidebar-foreground hover:bg-sidebar-accent focus-visible:ring-sidebar-ring focus-visible:ring-offset-sidebar"
        >
          <LogOutIcon aria-hidden="true" />
          ออกจากระบบ
        </SubmitButton>
      </form>
    </div>
  );
}

// The frame of every page after signing in. The page itself checks the user again.
export default async function AppLayout({ children }: LayoutProps<"/">) {
  const user = await requireUser({ allowTemporaryPassword: true });
  const isAdmin = user.role === "admin";
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[250px_1fr]">
      <div className="hidden bg-sidebar lg:block print:hidden">
        <aside className="sticky top-0 flex h-dvh flex-col gap-6 overflow-y-auto py-5">
          <Link
            href="/"
            className="mx-3 rounded-xl bg-card px-3 py-3 text-foreground outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
          >
            <BrandLockup />
          </Link>
          <SideMenu isAdmin={isAdmin} />
          <div className="mt-auto border-t border-sidebar-border px-3 pt-4">
            <Account user={user} />
          </div>
        </aside>
      </div>
      <div className="flex min-w-0 flex-col">
        <header className="flex h-14 items-center border-b border-border bg-card px-4 lg:hidden print:hidden">
          <Link href="/" className="rounded-md">
            <BrandLockup />
          </Link>
        </header>
        <main className="mx-auto w-full max-w-[1200px] flex-1 px-4 py-5 pb-[calc(var(--bottom-bar-h)+1.5rem)] md:px-6 md:py-7 lg:pb-8">
          {children}
        </main>
      </div>
      <BottomBar isAdmin={isAdmin} footer={<Account user={user} />} />
    </div>
  );
}
