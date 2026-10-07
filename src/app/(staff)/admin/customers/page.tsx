import { StoreIcon } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";

import { DataTable, type Column } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { LinkButton } from "@/components/link-button";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { logger } from "@/lib/logger";
import { createGuardedClient } from "@/lib/auth";

export const metadata: Metadata = {
  title: "เจ้าของสินค้า · Pinnacle Express",
};

type CustomerRow = {
  id: string;
  code: string;
  name: string;
  contact_name: string | null;
  phone: string | null;
  is_active: boolean;
  default_track_lots: boolean;
  default_track_expiry: boolean;
  default_track_serial: boolean | null;
};

function defaultsSummary(row: CustomerRow): string {
  const parts: string[] = [];
  if (row.default_track_lots) parts.push("ล็อต");
  if (row.default_track_expiry) parts.push("BBD");
  if (row.default_track_serial === true) parts.push("Serial");
  return parts.length > 0 ? parts.join(" · ") : "-";
}

const COLUMNS: Column<CustomerRow>[] = [
  { key: "code", header: "รหัส", cell: (row) => row.code, mono: true },
  { key: "name", header: "ชื่อ", cell: (row) => row.name },
  {
    key: "contact",
    header: "ผู้ติดต่อ",
    cell: (row) =>
      [row.contact_name, row.phone].filter(Boolean).join(" · ") || "-",
  },
  { key: "defaults", header: "ค่าเริ่มต้นสินค้าใหม่", cell: defaultsSummary },
  {
    key: "status",
    header: "สถานะ",
    cell: (row) => (
      <StatusBadge status={row.is_active ? "active" : "inactive"} />
    ),
  },
  {
    key: "manage",
    header: "จัดการ",
    cell: (row) => (
      <LinkButton
        href={`/admin/customers/${row.id}`}
        variant="secondary"
        size="sm"
      >
        แก้ไข
      </LinkButton>
    ),
  },
];

async function CustomerList() {
  const supabase = await createGuardedClient(["admin"], { mfa: true });
  const { data, error } = await supabase
    .from("customers")
    .select(
      "id, code, name, contact_name, phone, is_active, default_track_lots, default_track_expiry, default_track_serial",
    )
    .order("code");
  if (error) {
    logger.error("customers.list_failed", error);
    return (
      <EmptyState
        icon={StoreIcon}
        title="โหลดรายชื่อไม่สำเร็จ กรุณาลองใหม่อีกครั้ง"
      />
    );
  }
  if (data.length === 0) {
    return (
      <EmptyState
        icon={StoreIcon}
        title="ยังไม่มีเจ้าของสินค้า"
        action={
          <LinkButton href="/admin/customers/new">
            เพิ่มเจ้าของสินค้า
          </LinkButton>
        }
      />
    );
  }
  return (
    <DataTable
      caption="รายชื่อเจ้าของสินค้า"
      columns={COLUMNS}
      rows={data}
      getRowKey={(row) => row.id}
    />
  );
}

export default function CustomersPage() {
  return (
    <>
      <PageHeader
        title="เจ้าของสินค้า"
        description="ร้านค้าและแบรนด์ที่ฝากสินค้า (ปิดใช้งานได้ ลบไม่ได้)"
        actions={
          <LinkButton href="/admin/customers/new">
            เพิ่มเจ้าของสินค้า
          </LinkButton>
        }
      />
      <Suspense fallback={<Skeleton className="h-64 w-full" />}>
        <CustomerList />
      </Suspense>
    </>
  );
}
