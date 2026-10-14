import type { ReactNode } from "react";

import { requireFeature } from "@/lib/feature-gate";

// Scan lookup and moving stock between shelves are hidden (404) while the "advanced tools" switch is off (docs/simple-flow-contracts.md).
export default async function ScanLayout({
  children,
}: {
  children: ReactNode;
}) {
  await requireFeature("advancedTools");
  return children;
}
