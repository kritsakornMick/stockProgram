import type { Metadata } from "next";
import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { UserForm } from "@/features/users/components/user-form";
import { listCustomerOptions } from "@/features/customers/queries";

export const metadata: Metadata = { title: "เพิ่มผู้ใช้ · Pinnacle Express" };

async function NewUserForm() {
  const customers = await listCustomerOptions();
  return <UserForm mode="create" customers={customers} />;
}

export default function NewUserPage() {
  return (
    <>
      <PageHeader
        title="เพิ่มผู้ใช้"
        backHref="/admin/users"
        backLabel="รายชื่อผู้ใช้"
      />
      <Suspense fallback={<Skeleton className="h-64 w-full max-w-xl" />}>
        <NewUserForm />
      </Suspense>
    </>
  );
}
