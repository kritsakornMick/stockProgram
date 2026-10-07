import { UserCheckIcon, UserXIcon } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { ConfirmAction } from "@/components/confirm-action";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  deactivateCustomerAction,
  reactivateCustomerAction,
} from "@/features/customers/actions";
import { CustomerForm } from "@/features/customers/components/customer-form";
import { logger } from "@/lib/logger";
import { createGuardedClient } from "@/lib/auth";
import { uuid } from "@/lib/zod-helpers";

export const metadata: Metadata = {
  title: "แก้ไขเจ้าของสินค้า · Pinnacle Express",
};

async function CustomerDetail({
  params,
}: {
  params: PageProps<"/admin/customers/[id]">["params"];
}) {
  const { id } = await params;
  if (!uuid.safeParse(id).success) notFound();

  const supabase = await createGuardedClient(["admin"], { mfa: true });
  const { data: customer, error } = await supabase
    .from("customers")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) logger.error("customers.detail_failed", error);
  if (!customer) notFound();

  return (
    <div className="flex flex-col gap-6">
      <StatusBadge status={customer.is_active ? "active" : "inactive"} />
      <CustomerForm
        mode="edit"
        defaults={{
          id: customer.id,
          code: customer.code,
          name: customer.name,
          contactName: customer.contact_name,
          phone: customer.phone,
          email: customer.email,
          address: customer.address,
          defaultTrackLots: customer.default_track_lots,
          defaultTrackExpiry: customer.default_track_expiry,
          defaultTrackSerial: customer.default_track_serial,
        }}
      />
      <section className="flex max-w-2xl flex-col gap-3 border-t border-border pt-6">
        <h2 className="text-[22px] font-semibold">สถานะ</h2>
        {customer.is_active ? (
          <div>
            <ConfirmAction
              triggerLabel="ปิดใช้งานเจ้าของสินค้า"
              triggerIcon={<UserXIcon aria-hidden="true" />}
              title="ปิดใช้งานเจ้าของสินค้านี้?"
              description="จะนำเข้าสินค้าหรือเพิ่มผู้ใช้ให้เจ้าของสินค้านี้ไม่ได้ จนกว่าจะเปิดใช้งานอีกครั้ง ข้อมูลเดิมยังอยู่ครบ"
              confirmLabel="ปิดใช้งาน"
              danger
              action={deactivateCustomerAction}
              fields={{ id: customer.id }}
            />
          </div>
        ) : (
          <div>
            <ConfirmAction
              triggerLabel="เปิดใช้งานเจ้าของสินค้า"
              triggerIcon={<UserCheckIcon aria-hidden="true" />}
              triggerVariant="secondary"
              title="เปิดใช้งานเจ้าของสินค้านี้อีกครั้ง?"
              description="จะนำเข้าสินค้าและเพิ่มผู้ใช้ให้เจ้าของสินค้านี้ได้อีกครั้ง"
              confirmLabel="เปิดใช้งาน"
              action={reactivateCustomerAction}
              fields={{ id: customer.id }}
            />
          </div>
        )}
      </section>
    </div>
  );
}

export default function CustomerDetailPage(
  props: PageProps<"/admin/customers/[id]">,
) {
  return (
    <>
      <PageHeader
        title="แก้ไขเจ้าของสินค้า"
        backHref="/admin/customers"
        backLabel="เจ้าของสินค้า"
      />
      <Suspense fallback={<Skeleton className="h-64 w-full max-w-2xl" />}>
        <CustomerDetail params={props.params} />
      </Suspense>
    </>
  );
}
