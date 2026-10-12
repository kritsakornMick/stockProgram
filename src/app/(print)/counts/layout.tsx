import type { ReactNode } from "react";

import { PrintGate } from "@/components/print-gate";

export default function CountsPrintLayout({
  children,
}: {
  children: ReactNode;
}) {
  return <PrintGate>{children}</PrintGate>;
}
