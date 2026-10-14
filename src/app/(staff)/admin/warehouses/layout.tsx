import type { ReactNode } from "react";

import { requireFeature } from "@/lib/feature-gate";

// Warehouse and location management are hidden (404) while the "advanced tools" switch is off (docs/simple-flow-contracts.md).
export default async function WarehousesLayout({
  children,
}: {
  children: ReactNode;
}) {
  await requireFeature("advancedTools");
  return children;
}
