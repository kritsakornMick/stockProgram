import type { ReactNode } from "react";
import { Suspense } from "react";

import { StaffShell } from "@/components/shells";
import { Skeleton } from "@/components/ui/skeleton";
import { requireRole } from "@/lib/auth";

// The session is read at request time, so the shell lives behind a Suspense boundary
// (node_modules/next/dist/docs/01-app/02-guides/authentication-with-cache-components.md).
async function StaffGate({ children }: { children: ReactNode }) {
  const user = await requireRole(["admin", "staff"]);
  return <StaffShell user={user}>{children}</StaffShell>;
}

function ShellSkeleton() {
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[240px_1fr]">
      <aside className="hidden bg-sidebar lg:block" />
      <div className="flex flex-col">
        <div className="h-16 border-b border-border bg-card" />
        <div className="flex flex-col gap-4 p-4 md:p-6">
          <Skeleton className="h-9 w-64" />
          <Skeleton className="h-40 w-full" />
        </div>
      </div>
    </div>
  );
}

export default function StaffLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<ShellSkeleton />}>
      <StaffGate>{children}</StaffGate>
    </Suspense>
  );
}
