import type { ReactNode } from "react";

import { PrintGate } from "@/components/print-gate";

export default function OrdersPrintLayout({
  children,
}: {
  children: ReactNode;
}) {
  return <PrintGate>{children}</PrintGate>;
}
