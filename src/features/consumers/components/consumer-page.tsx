import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { loadConsumers } from "../queries";
import type { ConsumerScreen } from "../types";
import { ConsumerWorkspace } from "./workspace";
async function Content({
  portal = false,
  screen = "overview",
  params,
}: {
  portal?: boolean;
  screen?: ConsumerScreen;
  params?: Promise<{ id: string }>;
}) {
  const id = params ? (await params).id : undefined;
  return (
    <ConsumerWorkspace boot={await loadConsumers(portal, id)} screen={screen} />
  );
}
export function ConsumerPage(props: {
  portal?: boolean;
  screen?: ConsumerScreen;
  params?: Promise<{ id: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="space-y-4">
          <p role="status">กำลังโหลดฐานข้อมูลผู้บริโภค…</p>
          <Skeleton className="h-32 w-full" />
          <Skeleton className="h-96 w-full" />
        </div>
      }
    >
      <Content {...props} />
    </Suspense>
  );
}
