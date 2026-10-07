import { QrSvg } from "@/components/qr-svg";
import {
  LABEL_PRESETS,
  type LabelData,
  type LabelPreset,
} from "@/features/labels/presets";

// Print CSS: one label per page on rolls, 3x8 per page on A4. Black and white only, no app chrome
// (docs/DESIGN.md §5.5). The @page rule makes the browser print at the label size.
function printCss(preset: LabelPreset): string {
  const { label, grid } = preset;
  return `
@page { size: ${preset.page}; margin: 0; }
@media print {
  html, body { background: #fff !important; }
  .no-print { display: none !important; }
  .label-preview { padding: 0 !important; gap: 0 !important; background: #fff !important; }
  .label-page { box-shadow: none !important; border: 0 !important; margin: 0 !important; }
  .label { border: 0 !important; }
}
.label-page { break-after: page; page-break-after: always; background: #fff; }
.label-page:last-child { break-after: auto; page-break-after: auto; }
.label { width: ${label.width}mm; height: ${label.height}mm; box-sizing: border-box; overflow: hidden; color: #000; background: #fff; display: flex; align-items: center; gap: 1.5mm; padding: 1.5mm; }
${
  grid
    ? `.label-page { width: ${grid.columns * label.width}mm; display: grid; grid-template-columns: repeat(${grid.columns}, ${label.width}mm); grid-auto-rows: ${label.height}mm; }`
    : ""
}
.label [data-testid="qr-svg"] { width: ${preset.qr}mm; height: ${preset.qr}mm; flex-shrink: 0; }
.label .name { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; line-height: 1.2; }
`;
}

function chunk<T>(items: T[], size: number): T[][] {
  const pages: T[][] = [];
  for (let i = 0; i < items.length; i += size)
    pages.push(items.slice(i, i + size));
  return pages;
}

async function Label({
  data,
  preset,
}: {
  data: LabelData;
  preset: LabelPreset;
}) {
  const textStyle = { fontSize: `${preset.textPt}pt` };
  const strongStyle = { fontSize: `${preset.skuPt}pt` };

  return (
    <div
      className="label border border-dashed border-border"
      data-testid="label"
    >
      <QrSvg
        value={data.qr}
        label={`QR code ${data.qr}`}
        className="shrink-0 bg-white"
      />
      <div className="flex min-w-0 flex-col justify-center gap-[0.5mm]">
        {data.kind === "product" ? (
          <>
            <span className="font-mono font-bold break-all" style={strongStyle}>
              {data.sku}
            </span>
            <span className="name" style={textStyle}>
              {data.name}
            </span>
            <span className="font-mono font-semibold" style={textStyle}>
              {data.customerCode}
            </span>
          </>
        ) : null}
        {data.kind === "location" ? (
          <>
            <span
              className="font-mono leading-none font-bold break-all"
              style={{ fontSize: `${preset.skuPt + 5}pt` }}
            >
              {data.code}
            </span>
            <span className="font-mono font-semibold" style={textStyle}>
              {data.warehouseCode}
            </span>
          </>
        ) : null}
        {data.kind === "serial" ? (
          <>
            <span className="font-mono font-bold break-all" style={strongStyle}>
              {data.serial}
            </span>
            <span
              className="font-mono font-semibold break-all"
              style={textStyle}
            >
              {data.sku}
            </span>
          </>
        ) : null}
      </div>
    </div>
  );
}

// The "unit serial label" (smallest roll, 40x25 mm: QR of the serial, the serial text and the
// SKU) used when generated serials are printed from Phase 2 on.
export async function UnitSerialLabel({
  serial,
  sku,
}: {
  serial: string;
  sku: string;
}) {
  return (
    <LabelSheet
      preset={LABEL_PRESETS["40x25"]}
      labels={[{ kind: "serial", qr: serial, serial, sku }]}
    />
  );
}

export async function LabelSheet({
  labels,
  preset,
}: {
  labels: LabelData[];
  preset: LabelPreset;
}) {
  const perPage = preset.grid ? preset.grid.columns * preset.grid.rows : 1;
  const pages = chunk(labels, perPage);
  return (
    <>
      <style>{printCss(preset)}</style>
      <div className="label-preview flex flex-col items-start gap-4 p-4">
        {pages.map((page, pageIndex) => (
          <div key={pageIndex} className="label-page">
            {page.map((data, index) => (
              <Label
                key={`${pageIndex}-${index}`}
                data={data}
                preset={preset}
              />
            ))}
          </div>
        ))}
      </div>
    </>
  );
}
