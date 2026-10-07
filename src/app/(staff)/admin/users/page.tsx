import { UserPlusIcon, UsersIcon } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";

import { DataTable, type Column } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { LinkButton } from "@/components/link-button";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { listUsers, type UserRow } from "@/features/users/queries";
import { formatDateTime } from "@/lib/dates";

export const metadata: Metadata = { title: "ผู้ใช้ · Pinnacle Express" };

const ROLE_LABELS = {
  admin: "ผู้ดูแลระบบ",
  staff: "พนักงานคลัง",
  customer: "เจ้าของสินค้า",
} as const;

const COLUMNS: Column<UserRow>[] = [
  {
    key: "name",
    header: "ชื่อ",
    cell: (row) => (
      <span className="flex flex-col">
        <span className="font-semibold">{row.fullName || "-"}</span>
        <span className="text-muted-foreground">{row.email}</span>
      </span>
    ),
  },
  { key: "role", header: "บทบาท", cell: (row) => ROLE_LABELS[row.role] },
  {
    key: "customer",
    header: "เจ้าของสินค้า",
    cell: (row) => row.customerCode ?? "-",
    mono: true,
  },
  {
    key: "active",
    header: "สถานะ",
    cell: (row) => (
      <StatusBadge status={row.isActive ? "active" : "inactive"} />
    ),
  },
  {
    key: "mfa",
    header: "MFA",
    cell: (row) => (row.mfaEnrolled ? "ตั้งค่าแล้ว" : "ยังไม่ตั้งค่า"),
  },
  {
    key: "last",
    header: "เข้าสู่ระบบล่าสุด",
    cell: (row) => formatDateTime(row.lastSignInAt),
  },
  {
    key: "manage",
    header: "จัดการ",
    cell: (row) => (
      <LinkButton href={`/admin/users/${row.id}`} variant="secondary" size="sm">
        แก้ไข
      </LinkButton>
    ),
  },
];

async function UserList() {
  const users = await listUsers();
  if (users.length === 0) {
    return <EmptyState icon={UsersIcon} title="ยังไม่มีผู้ใช้" />;
  }
  return (
    <DataTable
      caption="รายชื่อผู้ใช้"
      columns={COLUMNS}
      rows={users}
      getRowKey={(row) => row.id}
    />
  );
}

export default function UsersPage() {
  return (
    <>
      <PageHeader
        title="ผู้ใช้"
        description="ผู้ดูแลระบบสร้างบัญชีทั้งหมด (ไม่มีการสมัครเอง)"
        actions={
          <LinkButton href="/admin/users/new">
            <UserPlusIcon aria-hidden="true" />
            เพิ่มผู้ใช้
          </LinkButton>
        }
      />
      <Suspense fallback={<Skeleton className="h-64 w-full" />}>
        <UserList />
      </Suspense>
    </>
  );
}
