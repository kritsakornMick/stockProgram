import type { ReactNode } from "react";

import { requireFeature } from "@/lib/feature-gate";

// Hidden while the "counts" switch is off (docs/simple-flow-contracts.md).
export default async function CountVarianceReportLayout({
  children,
}: {
  children: ReactNode;
}) {
  await requireFeature("counts");
  return children;
}
