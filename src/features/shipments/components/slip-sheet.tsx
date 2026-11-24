import { QrSvg } from "@/components/qr-svg";
import type { SlipShipment } from "@/features/shipments/slip-queries";
import { bangkokDay, formatDate } from "@/lib/dates";

// Print CSS of the shipment slips: four slips (A6 each, 105 x 148.5 mm) on one A4 page, 2 x 2, black
// and white, dashed cut lines. The toolbar is hidden when printing.
export const SLIP_CSS = `
@page { size: A4; margin: 0; }
@media print {
  html, body { background: #fff !important; }
  .no-print { display: none !important; }
  .slip-preview { padding: 0 !important; gap: 0 !important; background: #fff !important; }
  .slip-page { box-shadow: none !important; margin: 0 !important; }
}
.slip-page { width: 210mm; height: 297mm; box-sizing: border-box; display: grid; grid-template-columns: 105mm 105mm; grid-template-rows: 148.5mm 148.5mm; background: #fff; break-after: page; page-break-after: always; }
.slip-page:last-child { break-after: auto; page-break-after: auto; }
.slip { width: 105mm; height: 148.5mm; box-sizing: border-box; padding: 7mm; overflow: hidden; color: #000; background: #fff; border: 0.3mm dashed #888; display: flex; flex-direction: column; gap: 2.5mm; font-size: 10pt; line-height: 1.25; }
.slip [data-testid="qr-svg"] { width: 34mm; height: 34mm; flex-shrink: 0; }
`;

const ITEMS_SHOWN = 8;

async function Slip({ slip }: { slip: SlipShipment }) {
  const total = slip.items.reduce((sum, item) => sum + item.qtyEa, 0);
  const shown = slip.items.slice(0, ITEMS_SHOWN);
  const more = slip.items.length - shown.length;
  return (
    <div className="slip" data-testid="slip" data-issue-no={slip.issueNo}>
      <div className="flex items-start gap-[3mm]">
        <QrSvg
          value={slip.issueNo}
          label={`QR code ${slip.issueNo}`}
          className="bg-white"
        />
        <div className="flex min-w-0 flex-1 flex-col gap-[1mm]">
          <span
            className="font-mono leading-none font-bold break-all"
            style={{ fontSize: "14pt" }}
            data-testid="slip-issue-no"
          >
            {slip.issueNo}
          </span>
          <span className="font-mono font-semibold">{slip.customerCode}</span>
          <span style={{ fontSize: "9pt" }}>
            {formatDate(bangkokDay(slip.createdAt))}
            {slip.activityRef ? ` · ${slip.activityRef}` : ""}
          </span>
        </div>
      </div>
      <div className="border-t border-black pt-[2mm]">
        <p className="font-bold" style={{ fontSize: "14pt" }}>
          {slip.recipientName}
        </p>
        {slip.recipientPhone ? (
          <p className="font-mono font-semibold" style={{ fontSize: "12pt" }}>
            {slip.recipientPhone}
          </p>
        ) : null}
        <p className="break-words">
          {slip.recipientAddress}
          {slip.recipientPostcode ? ` ${slip.recipientPostcode}` : ""}
        </p>
      </div>
      <div className="min-h-0 flex-1 border-t border-black pt-[2mm]">
        <ul>
          {shown.map((item) => (
            <li
              key={item.sku}
              className="flex items-baseline justify-between gap-[3mm]"
            >
              <span className="min-w-0 truncate">
                <span className="font-mono text-[9pt]">{item.sku}</span>{" "}
                {item.name}
              </span>
              <span className="shrink-0 font-mono font-bold">
                ×{item.qtyEa.toLocaleString("th-TH")}
              </span>
            </li>
          ))}
        </ul>
        {more > 0 ? (
          <p className="text-[9pt]">
            และอีก {more.toLocaleString("th-TH")} รายการ
          </p>
        ) : null}
      </div>
      <p className="text-right font-semibold">
        รวม {total.toLocaleString("th-TH")} ชิ้น
      </p>
    </div>
  );
}

function pagesOf<T>(items: T[], size: number): T[][] {
  const pages: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    pages.push(items.slice(i, i + size));
  }
  return pages;
}

export function SlipSheet({ slips }: { slips: SlipShipment[] }) {
  return (
    <div
      className="slip-preview flex flex-col gap-4 overflow-x-auto bg-muted p-4"
      data-testid="slip-sheet"
    >
      <style>{SLIP_CSS}</style>
      {pagesOf(slips, 4).map((page) => (
        <div
          key={page[0]?.issueId}
          className="slip-page mx-auto shrink-0 shadow-sm"
          data-testid="slip-page"
        >
          {page.map((slip) => (
            <Slip key={slip.issueId} slip={slip} />
          ))}
        </div>
      ))}
    </div>
  );
}
