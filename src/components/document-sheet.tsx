import type { ReactNode } from "react";

import { BrandMark } from "@/components/brand-mark";
import { PrintButton } from "@/components/print-button";
import { LinkButton } from "@/components/link-button";

// Print CSS for A4 documents (docs/DESIGN.md §5.5): black and white only, no app chrome.
const PRINT_CSS = `
@page { size: A4; margin: 12mm; }
@media print {
  .no-print { display: none !important; }
  html, body { background: #fff !important; }
  .document-sheet { box-shadow: none !important; border: 0 !important; margin: 0 !important; width: auto !important; padding: 0 !important; }
}
.document-sheet table { border-collapse: collapse; width: 100%; }
.document-sheet th, .document-sheet td { border: 1px solid #000; padding: 4px 6px; vertical-align: top; }
.document-sheet th { font-weight: 700; text-align: left; }
`;

// An A4 paper document (goods received note, delivery note). Everything is black on white, with
// borders for emphasis. The toolbar above it is hidden when printing.
export function DocumentSheet({
  title,
  documentNo,
  backHref,
  fields,
  children,
}: {
  title: string;
  documentNo: string;
  backHref: string;
  fields: { label: string; value: string }[];
  children: ReactNode;
}) {
  return (
    <div className="min-h-dvh bg-muted print:bg-white">
      <style>{PRINT_CSS}</style>
      <div className="no-print sticky top-0 z-10 flex flex-wrap items-center gap-3 border-b border-border bg-card p-3">
        <LinkButton href={backHref} variant="secondary">
          กลับ
        </LinkButton>
        <PrintButton />
      </div>
      <article className="document-sheet mx-auto my-4 w-full max-w-[210mm] border border-border bg-white p-[12mm] text-[11pt] leading-snug text-black">
        <header className="flex items-start justify-between gap-4 border-b-2 border-black pb-3">
          <div className="flex items-center gap-3">
            <BrandMark variant="black" className="h-10" />
            <span className="text-xl font-bold">Pinnacle Express</span>
          </div>
          <div className="text-right">
            <h1 className="text-xl font-bold">{title}</h1>
            <p
              className="font-mono text-lg font-bold"
              data-testid="document-no"
            >
              {documentNo}
            </p>
          </div>
        </header>
        <dl className="my-3 grid grid-cols-2 gap-x-6 gap-y-1">
          {fields.map((field) => (
            <div key={field.label} className="flex gap-2">
              <dt className="font-bold">{field.label}:</dt>
              <dd data-testid={`field-${field.label}`}>{field.value || "-"}</dd>
            </div>
          ))}
        </dl>
        {children}
      </article>
    </div>
  );
}

export function SignatureBoxes({ labels }: { labels: string[] }) {
  return (
    <div className="mt-10 grid grid-cols-3 gap-6">
      {labels.map((label) => (
        <div key={label} className="flex flex-col gap-10">
          <div className="border-b border-black" />
          <p className="text-center font-bold">{label}</p>
          <p className="text-center text-[10pt]">
            วันที่ ____ / ____ / ________
          </p>
        </div>
      ))}
    </div>
  );
}
