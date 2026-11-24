import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { UserActions } from "@/features/users/components/user-actions";
import { UserForm } from "@/features/users/components/user-form";
import { listCustomerOptions } from "@/features/customers/queries";
import { getUser } from "@/features/users/queries";
import { requireRole } from "@/lib/auth";
import { uuid } from "@/lib/zod-helpers";
import { ConsumerAccessControl } from "@/features/consumers/components/access-control";

export const metadata: Metadata = { title: "แก้ไขผู้ใช้ · Pinnacle Express" };

async function UserDetail({
  params,
}: {
  params: PageProps<"/admin/users/[id]">["params"];
}) {
  const { id } = await params;
  if (!uuid.safeParse(id).success) notFound();

  const [self, user, customers] = await Promise.all([
    requireRole(["admin"], { mfa: true }),
    getUser(id),
    listCustomerOptions(),
  ]);
  if (!user) notFound();

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-3">
        <StatusBadge status={user.isActive ? "active" : "inactive"} />
        <span className="text-base text-muted-foreground">{user.email}</span>
      </div>
      <UserForm
        mode="edit"
        customers={customers}
        defaults={{
          id: user.id,
          email: user.email,
          fullName: user.fullName,
          role: user.role,
          customerId: user.customerId,
        }}
      />
      <section className="flex max-w-xl flex-col gap-3 border-t border-border pt-6">
        <h2 className="text-[22px] font-semibold">สถานะบัญชี</h2>
        <UserActions
          id={user.id}
          isActive={user.isActive}
          isSelf={user.id === self.id}
        />
      </section>
      {user.role === "staff" ? (
        <ConsumerAccessControl id={user.id} allowed={user.consumerAccess} />
      ) : null}
    </div>
  );
}

export default function UserDetailPage(props: PageProps<"/admin/users/[id]">) {
  return (
    <>
      <PageHeader
        title="แก้ไขผู้ใช้"
        backHref="/admin/users"
        backLabel="รายชื่อผู้ใช้"
      />
      <Suspense fallback={<Skeleton className="h-64 w-full max-w-xl" />}>
        <UserDetail params={props.params} />
      </Suspense>
    </>
  );
}
