import { PrinterIcon, UserCheckIcon, UserXIcon } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { ConfirmAction } from "@/components/confirm-action";
import { DataTable, type Column } from "@/components/data-table";
import { LinkButton } from "@/components/link-button";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  deactivateWarehouseAction,
  reactivateWarehouseAction,
} from "@/features/warehouses/actions";
import {
  AddLocationForm,
  BulkLocationForm,
} from "@/features/warehouses/components/location-forms";
import { LocationToggle } from "@/features/warehouses/components/location-toggle";
import { WarehouseForm } from "@/features/warehouses/components/warehouse-form";
import { logger } from "@/lib/logger";
import { createGuardedClient } from "@/lib/auth";
import { locationKindStatus } from "@/lib/status";
import { uuid } from "@/lib/zod-helpers";

export const metadata: Metadata = { title: "จัดการคลัง · Pinnacle Express" };

type LocationRow = {
  id: string;
  code: string;
  kind: "storage" | "receiving" | "damaged" | "shipping";
  qr_code: string;
  is_active: boolean;
};

function columnsFor(warehouseId: string): Column<LocationRow>[] {
  return [
    { key: "code", header: "ตำแหน่ง", cell: (row) => row.code, mono: true },
    {
      key: "kind",
      header: "ประเภท",
      cell: (row) => <StatusBadge status={locationKindStatus(row.kind)} />,
    },
    { key: "qr", header: "รหัส QR", cell: (row) => row.qr_code, mono: true },
    {
      key: "status",
      header: "สถานะ",
      cell: (row) => (
        <StatusBadge status={row.is_active ? "active" : "inactive"} />
      ),
    },
    {
      key: "toggle",
      header: "จัดการ",
      cell: (row) =>
        row.kind === "receiving" || row.kind === "damaged" ? (
          <span className="text-muted-foreground">ตำแหน่งประจำคลัง</span>
        ) : (
          <LocationToggle
            id={row.id}
            warehouseId={warehouseId}
            isActive={row.is_active}
          />
        ),
    },
  ];
}

async function WarehouseDetail({
  params,
}: {
  params: PageProps<"/admin/warehouses/[id]">["params"];
}) {
  const { id } = await params;
  if (!uuid.safeParse(id).success) notFound();

  const supabase = await createGuardedClient(["admin"], { mfa: true });
  const [
    { data: warehouse, error },
    { data: locations, error: locationError, count: locationTotal },
  ] = await Promise.all([
    supabase.from("warehouses").select("*").eq("id", id).maybeSingle(),
    supabase
      .from("locations")
      .select("id, code, kind, qr_code, is_active", { count: "exact" })
      .eq("warehouse_id", id)
      .order("code")
      .limit(500),
  ]);
  if (error) logger.error("warehouses.detail_failed", error);
  if (locationError) logger.error("locations.list_failed", locationError);
  if (!warehouse) notFound();

  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-4">
        <StatusBadge
          status={warehouse.is_active ? "active" : "inactive"}
          className="w-fit"
        />
        <WarehouseForm
          mode="edit"
          defaults={{
            id: warehouse.id,
            code: warehouse.code,
            name: warehouse.name,
            address: warehouse.address,
          }}
        />
        {warehouse.is_active ? (
          <div>
            <ConfirmAction
              triggerLabel="ปิดใช้งานคลัง"
              triggerIcon={<UserXIcon aria-hidden="true" />}
              title="ปิดใช้งานคลังนี้?"
              description="เจ้าของสินค้าจะไม่เห็นคลังนี้ ข้อมูลเดิมยังอยู่ครบ เปิดใช้งานกลับได้"
              confirmLabel="ปิดใช้งาน"
              danger
              action={deactivateWarehouseAction}
              fields={{ id: warehouse.id }}
            />
          </div>
        ) : (
          <div>
            <ConfirmAction
              triggerLabel="เปิดใช้งานคลัง"
              triggerIcon={<UserCheckIcon aria-hidden="true" />}
              triggerVariant="secondary"
              title="เปิดใช้งานคลังนี้อีกครั้ง?"
              description="เจ้าของสินค้าจะเห็นคลังนี้อีกครั้ง"
              confirmLabel="เปิดใช้งาน"
              action={reactivateWarehouseAction}
              fields={{ id: warehouse.id }}
            />
          </div>
        )}
      </section>

      <section className="flex max-w-2xl flex-col gap-3 border-t border-border pt-6">
        <h2 className="text-[22px] font-semibold">เพิ่มตำแหน่ง 1 ตำแหน่ง</h2>
        <AddLocationForm warehouseId={warehouse.id} />
      </section>

      <section className="flex max-w-2xl flex-col gap-3 border-t border-border pt-6">
        <h2 className="text-[22px] font-semibold">เพิ่มตำแหน่งเป็นช่วง</h2>
        <p className="text-base text-muted-foreground">
          เช่น โซน A แถว 1-10 ชั้น 1-5 จะได้ A-01-01 ถึง A-10-05
          ตำแหน่งที่มีอยู่แล้วจะถูกข้าม
        </p>
        <BulkLocationForm warehouseId={warehouse.id} />
      </section>

      <section className="flex flex-col gap-3 border-t border-border pt-6">
        <h2 className="text-[22px] font-semibold">
          ตำแหน่งทั้งหมด ({(locationTotal ?? 0).toLocaleString("th-TH")})
        </h2>
        {(locationTotal ?? 0) > (locations ?? []).length ? (
          <p className="text-base text-muted-foreground">
            แสดง {(locations ?? []).length.toLocaleString("th-TH")} ตำแหน่งแรก
            (เรียงตามรหัส)
          </p>
        ) : null}
        <div>
          <LinkButton
            href={`/labels/locations?warehouse=${warehouse.id}`}
            variant="secondary"
          >
            <PrinterIcon aria-hidden="true" />
            พิมพ์ฉลากตำแหน่งทั้งคลัง
          </LinkButton>
        </div>
        <DataTable
          caption="ตำแหน่งในคลัง"
          columns={columnsFor(warehouse.id)}
          rows={locations ?? []}
          getRowKey={(row) => row.id}
        />
      </section>
    </div>
  );
}

export default function WarehouseDetailPage(
  props: PageProps<"/admin/warehouses/[id]">,
) {
  return (
    <>
      <PageHeader
        title="จัดการคลัง"
        backHref="/admin/warehouses"
        backLabel="คลังสินค้า"
      />
      <Suspense fallback={<Skeleton className="h-64 w-full max-w-xl" />}>
        <WarehouseDetail params={props.params} />
      </Suspense>
    </>
  );
}
