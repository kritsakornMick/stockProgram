import type { Metadata } from "next";
import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { listCustomerOptions } from "@/features/customers/queries";
import { IssueForm } from "@/features/stock/components/issue-form";
import { listWarehouseOptions } from "@/features/stock/queries";
import { uuidParam } from "@/lib/search-params";

export const metadata: Metadata = { title: "สร้างใบเบิก · Pinnacle Express" };

async function NewIssue({ customer }: { customer: string }) {
  const [customers, warehouses] = await Promise.all([
    listCustomerOptions(),
    listWarehouseOptions(),
  ]);
  return (
    <IssueForm
      customers={customers}
      warehouses={warehouses}
      defaultCustomerId={customer}
    />
  );
}

async function NewIssueFromParams({
  searchParams,
}: {
  searchParams: PageProps<"/issues/new">["searchParams"];
}) {
  return <NewIssue customer={uuidParam((await searchParams).customer)} />;
}

export default function NewIssuePage(props: PageProps<"/issues/new">) {
  return (
    <>
      <PageHeader
        title="สร้างใบเบิก/ส่งสินค้าออก"
        backHref="/issues"
        backLabel="เบิก/ส่งออก"
        description="สร้างแล้วจึงสแกนสินค้าที่จะเบิก"
      />
      <Suspense fallback={<Skeleton className="h-96 w-full max-w-2xl" />}>
        <NewIssueFromParams searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}
