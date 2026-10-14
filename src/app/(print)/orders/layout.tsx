import type { ReactNode } from "react";

import { PrintGate } from "@/components/print-gate";
import { FeatureGuard } from "@/components/feature-guard";

export default function OrdersPrintLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <FeatureGuard feature="orders">
      <PrintGate>{children}</PrintGate>
    </FeatureGuard>
  );
}
