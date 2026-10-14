import type { ReactNode } from "react";

import { PrintGate } from "@/components/print-gate";
import { FeatureGuard } from "@/components/feature-guard";

export default function CountsPrintLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <FeatureGuard feature="counts">
      <PrintGate>{children}</PrintGate>
    </FeatureGuard>
  );
}
