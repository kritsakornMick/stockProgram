import type { ReactNode } from "react";

import { requireFeature } from "@/lib/feature-gate";

// The expiring report are hidden (404) while the "advanced tools" switch is off (docs/simple-flow-contracts.md).
export default async function ExpiringReportLayout({
  children,
}: {
  children: ReactNode;
}) {
  await requireFeature("advancedTools");
  return children;
}
