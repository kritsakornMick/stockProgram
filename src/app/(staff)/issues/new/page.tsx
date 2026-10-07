import type { Metadata } from "next";
import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { listCustomerOptions } from "@/features/customers/queries";
import { IssueForm } from "@/features/stock/components/issue-form";
import { listWarehouseOptions } from "@/features/stock/queries";

export const metadata: Metadata = { title: "สร้างใบเบิก · Pinnacle Express" };

async function NewIssue() {
  const [customers, warehouses] = await Promise.all([
    listCustomerOptions(),
    listWarehouseOptions(),
  ]);
  return <IssueForm customers={customers} warehouses={warehouses} />;
}

export default function NewIssuePage() {
  return (
    <>
      <PageHeader
        title="สร้างใบเบิก/ส่งสินค้าออก"
        backHref="/issues"
        backLabel="เบิก/ส่งออก"
        description="สร้างแล้วจึงสแกนสินค้าที่จะเบิก"
      />
      <Suspense fallback={<Skeleton className="h-96 w-full max-w-2xl" />}>
        <NewIssue />
      </Suspense>
    </>
  );
}
