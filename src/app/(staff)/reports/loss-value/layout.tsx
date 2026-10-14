import type { ReactNode } from "react";

import { requireFeature } from "@/lib/feature-gate";

// The loss value report are hidden (404) while the "advanced tools" switch is off (docs/simple-flow-contracts.md).
export default async function LossValueReportLayout({
  children,
}: {
  children: ReactNode;
}) {
  await requireFeature("advancedTools");
  return children;
}
