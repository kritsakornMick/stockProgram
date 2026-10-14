import type { ReactNode } from "react";

import { requireFeature } from "@/lib/feature-gate";

// Hidden while the "orders" switch is off (docs/simple-flow-contracts.md).
export default async function ReturnsReportLayout({
  children,
}: {
  children: ReactNode;
}) {
  await requireFeature("orders");
  return children;
}
