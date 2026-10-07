import type { ReactNode } from "react";

import { PrintGate } from "@/components/print-gate";

export default function IssuesPrintLayout({
  children,
}: {
  children: ReactNode;
}) {
  return <PrintGate>{children}</PrintGate>;
}
