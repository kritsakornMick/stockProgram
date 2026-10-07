import { WarehouseIcon } from "lucide-react";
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

export const metadata: Metadata = { title: "คลังสินค้า · Pinnacle Express" };

type WarehouseRow = {
  id: string;
  code: string;
  name: string;
  address: string | null;
  is_active: boolean;
};

const COLUMNS: Column<WarehouseRow>[] = [
  { key: "code", header: "รหัส", cell: (row) => row.code, mono: true },
  { key: "name", header: "ชื่อคลัง", cell: (row) => row.name },
  { key: "address", header: "ที่อยู่", cell: (row) => row.address ?? "-" },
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
        href={`/admin/warehouses/${row.id}`}
        variant="secondary"
        size="sm"
      >
        จัดการคลังและตำแหน่ง
      </LinkButton>
    ),
  },
];

async function WarehouseList() {
  const supabase = await createGuardedClient(["admin"], { mfa: true });
  const { data, error } = await supabase
    .from("warehouses")
    .select("id, code, name, address, is_active")
    .order("code");
  if (error) {
    logger.error("warehouses.list_failed", error);
    return (
      <EmptyState
        icon={WarehouseIcon}
        title="โหลดรายการคลังไม่สำเร็จ กรุณาลองใหม่อีกครั้ง"
      />
    );
  }
  if (data.length === 0) {
    return (
      <EmptyState
        icon={WarehouseIcon}
        title="ยังไม่มีคลังสินค้า"
        action={<LinkButton href="/admin/warehouses/new">เพิ่มคลัง</LinkButton>}
      />
    );
  }
  return (
    <DataTable
      caption="รายการคลังสินค้า"
      columns={COLUMNS}
      rows={data}
      getRowKey={(row) => row.id}
    />
  );
}

export default function WarehousesPage() {
  return (
    <>
      <PageHeader
        title="คลังสินค้า"
        description="ระบบรองรับหลายคลัง แต่ละคลังมีตำแหน่งจัดเก็บของตัวเอง"
        actions={
          <LinkButton href="/admin/warehouses/new">เพิ่มคลัง</LinkButton>
        }
      />
      <Suspense fallback={<Skeleton className="h-64 w-full" />}>
        <WarehouseList />
      </Suspense>
    </>
  );
}
