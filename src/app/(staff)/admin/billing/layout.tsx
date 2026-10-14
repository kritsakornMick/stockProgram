import type { ReactNode } from "react";

import { requireFeature } from "@/lib/feature-gate";

// Hidden while the "billing" switch is off (docs/simple-flow-contracts.md).
export default async function BillingLayout({
  children,
}: {
  children: ReactNode;
}) {
  await requireFeature("billing");
  return children;
}
