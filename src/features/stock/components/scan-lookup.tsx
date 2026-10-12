"use client";

import Link from "next/link";
import { useCallback, useState } from "react";

import { ScanInput, useScanCompletion } from "@/components/scan-input";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import {
  UnknownBarcodePanel,
  type CustomerChoice,
} from "@/features/stock/components/unknown-barcode-panel";
import {
  scanLookupAction,
  type ProductCard,
  type ScanLookup,
  type StockLine,
} from "@/features/stock/scan-actions";
import { formatBbd, formatDateTime } from "@/lib/dates";
import type { ActionError } from "@/lib/errors";
import { feedback } from "@/lib/feedback";
import { formatAmount, formatThb, formatUnitCost } from "@/lib/money";
import { locationKindStatus, formatSignedQuantity } from "@/lib/status";
import { expiryState } from "@/lib/uom";
import { cn } from "@/lib/utils";

const TYPE_LABELS: Record<string, string> = {
  receive: "รับเข้า",
  issue: "เบิกออก",
  adjust: "ปรับยอด",
  transfer_out: "ย้ายออก",
  transfer_in: "ย้ายเข้า",
  import: "นำเข้ายอดตั้งต้น",
};

const SERIAL_STATUS: Record<string, string> = {
  in_stock: "อยู่ในสต็อก",
  picked: "หยิบแล้ว",
  shipped: "ส่งออกแล้ว",
  damaged: "ชำรุด",
  lost: "สูญหาย",
};

// Scan to look up (docs/phase-3b D6): one scan input. A product shows its card, a location shows
// what is on that shelf, a serial shows where it is, and an unknown code can be linked to a
// product. Read only; the buttons open the receive, issue and move flows.
export function ScanLookup({ customers }: { customers: CustomerChoice[] }) {
  const [result, setResult] = useState<ScanLookup | null>(null);
  const [error, setError] = useState<ActionError | null>(null);
  const [linking, setLinking] = useState(false);
  const [busy, setBusy] = useState(false);
  const { resetKey, scanCompleted } = useScanCompletion();

  const lookup = useCallback(
    async (code: string) => {
      setBusy(true);
      setLinking(false);
      const response = await scanLookupAction({ code });
      setBusy(false);
      scanCompleted();
      if (!response.ok) {
        feedback("error");
        setError(response.error);
        setResult(null);
        return;
      }
      setError(null);
      setResult(response.data);
      feedback(response.data.kind === "unknown" ? "error" : "success");
    },
    [scanCompleted],
  );

  return (
    <div className="flex max-w-4xl flex-col gap-4" data-testid="scan-lookup">
      <ScanInput
        resetKey={resetKey}
        onScan={lookup}
        label="สแกน QR สินค้า บาร์โค้ด QR ตำแหน่ง หรือ Serial"
        disabled={busy}
      />

      {error ? (
        <p
          role="alert"
          className="rounded-md bg-danger p-4 text-lg font-semibold text-danger-foreground"
        >
          {error.message}
        </p>
      ) : null}

      {result?.kind === "product" ? (
        <ProductCardView card={result.card} />
      ) : null}

      {result?.kind === "choices" ? (
        <ul className="flex flex-col gap-2" aria-label="เลือกสินค้า">
          {result.products.map((item) => (
            <li key={item.id}>
              <Button
                type="button"
                variant="secondary"
                className="h-14 w-full justify-start"
                onClick={() => void lookup(item.qrCode)}
              >
                <span className="font-mono">{item.sku}</span>
                <span className="truncate">{item.name}</span>
                <span className="ml-auto font-mono text-sm">
                  {item.customerCode}
                </span>
              </Button>
            </li>
          ))}
        </ul>
      ) : null}

      {result?.kind === "location" ? (
        <section className="flex flex-col gap-3" data-testid="location-card">
          <h2 className="flex flex-wrap items-center gap-2 text-xl font-bold">
            ตำแหน่ง{" "}
            <span className="font-mono">
              {result.warehouseCode} / {result.code}
            </span>
            <StatusBadge
              status={locationKindStatus(result.locationKind as "storage")}
            />
          </h2>
          {result.lines.length === 0 ? (
            <p className="text-base text-muted-foreground">ตำแหน่งนี้ว่าง</p>
          ) : (
            <LinesTable lines={result.lines} showLocation={false} showProduct />
          )}
        </section>
      ) : null}

      {result?.kind === "serial" ? (
        <section className="flex flex-col gap-3" data-testid="serial-card">
          {result.matches.map((match) => (
            <div
              key={`${match.sku}-${match.serialNo}`}
              className="rounded-xl border border-border bg-card p-4"
            >
              <p className="font-mono text-lg font-bold">{match.serialNo}</p>
              <p className="text-base">
                <span className="font-mono font-semibold">{match.sku}</span>{" "}
                {match.productName} · {match.customerCode}
              </p>
              <p className="text-base">
                {SERIAL_STATUS[match.status] ?? match.status}
                {match.locationCode ? ` · ที่ ${match.locationCode}` : ""}
                {match.lotNo ? ` · ล็อต ${match.lotNo}` : ""}
              </p>
            </div>
          ))}
          <Link
            href={`/serials?q=${encodeURIComponent(result.serial)}`}
            className="inline-flex min-h-11 items-center text-base font-semibold text-info hover:underline"
          >
            ดูประวัติทั้งหมดของ Serial นี้
          </Link>
        </section>
      ) : null}

      {result?.kind === "unknown" ? (
        <div className="flex flex-col gap-3" data-testid="scan-unknown">
          <p
            role="alert"
            className="rounded-md bg-danger p-4 text-xl font-semibold text-danger-foreground"
          >
            ไม่พบ <span className="font-mono">{result.code}</span>
          </p>
          {result.looksLikeBarcode && !linking ? (
            <div>
              <Button type="button" onClick={() => setLinking(true)}>
                ผูกบาร์โค้ดนี้กับสินค้า
              </Button>
            </div>
          ) : null}
          {linking ? (
            <UnknownBarcodePanel
              code={result.code}
              customerId={null}
              customers={customers}
              onResolved={(match) => void lookup(match.qrCode)}
              onCancel={() => setLinking(false)}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function ProductCardView({ card }: { card: ProductCard }) {
  const { product } = card;
  const flows = {
    receive: `/receiving/quick?code=${encodeURIComponent(product.qrCode)}`,
    issue: `/issues/new?customer=${product.customerId}`,
    move: `/scan/move?product=${encodeURIComponent(product.qrCode)}`,
  };
  return (
    <section className="flex flex-col gap-4" data-testid="product-card">
      <div className="rounded-xl border border-border bg-card p-4">
        <p className="font-mono text-lg font-bold" data-testid="card-sku">
          {product.sku}
        </p>
        <p className="text-xl">{product.name}</p>
        <p className="text-base text-muted-foreground">
          {product.customerCode}
          {product.matchedUom
            ? ` · สแกนบาร์โค้ดของหน่วย ${product.matchedUom}`
            : ""}
        </p>
        <dl className="mt-3 grid gap-3 sm:grid-cols-4">
          <div>
            <dt className="text-[13px] font-medium text-muted-foreground">
              คงเหลือรวม
            </dt>
            <dd
              className="text-2xl font-bold tabular-nums"
              data-testid="card-total"
            >
              {card.totalEa.toLocaleString("th-TH")} {product.unit}
            </dd>
            <dd className="text-base tabular-nums">{card.packDisplay}</dd>
          </div>
          <div>
            <dt className="text-[13px] font-medium text-muted-foreground">
              มูลค่าสต็อก
            </dt>
            <dd
              className="text-2xl font-bold tabular-nums"
              data-testid="card-value"
            >
              {card.valueThb === null ? "-" : formatThb(card.valueThb)}
            </dd>
            {card.linesWithoutCost > 0 ? (
              <dd>
                <StatusBadge status="cost.missing" />
              </dd>
            ) : null}
          </div>
          <div>
            <dt className="text-[13px] font-medium text-muted-foreground">
              ต้นทุนมาตรฐาน
            </dt>
            <dd className="text-xl tabular-nums">
              {product.standardCost === null
                ? "-"
                : `${formatUnitCost(product.standardCost)} บาท/${product.unit}`}
            </dd>
          </div>
          <div>
            <dt className="text-[13px] font-medium text-muted-foreground">
              ราคาขาย
            </dt>
            <dd className="text-xl tabular-nums" data-testid="card-price">
              {product.sellingPrice === null
                ? "-"
                : product.sellingPrice === 0
                  ? "ไม่คิดราคา"
                  : `${formatAmount(product.sellingPrice)} บาท/${product.unit}`}
            </dd>
          </div>
        </dl>
        <div className="mt-4 flex flex-wrap gap-2">
          <Link
            href={flows.receive}
            className="inline-flex min-h-12 items-center rounded-full bg-primary px-5 text-base font-semibold text-primary-foreground"
          >
            รับเข้า
          </Link>
          <Link
            href={flows.issue}
            className="inline-flex min-h-12 items-center rounded-full border border-border bg-secondary px-5 text-base font-semibold text-secondary-foreground shadow-[0_2px_8px_rgb(26_26_26/0.12)] hover:bg-primary-soft"
          >
            เบิกออก
          </Link>
          <Link
            href={flows.move}
            className="inline-flex min-h-12 items-center rounded-full border border-border bg-secondary px-5 text-base font-semibold text-secondary-foreground shadow-[0_2px_8px_rgb(26_26_26/0.12)] hover:bg-primary-soft"
          >
            ย้าย
          </Link>
          <Link
            href={`/products/${product.id}`}
            className="inline-flex min-h-12 items-center px-3 text-base font-semibold text-info hover:underline"
          >
            รายละเอียดสินค้า
          </Link>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">คงเหลือตามตำแหน่งและล็อต</h2>
        {card.lines.length === 0 ? (
          <p className="text-base text-muted-foreground">
            สินค้านี้ยังไม่มีสต็อก
          </p>
        ) : (
          <LinesTable lines={card.lines} showLocation showProduct={false} />
        )}
      </div>

      <div className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">เคลื่อนไหวล่าสุด 10 รายการ</h2>
        <ul className="flex flex-col gap-1" data-testid="card-movements">
          {card.movements.map((move) => {
            const signed = formatSignedQuantity(move.qtyChange);
            return (
              <li
                key={move.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-card p-2 text-base"
              >
                <span>
                  {formatDateTime(move.createdAt)} ·{" "}
                  {TYPE_LABELS[move.type] ?? move.type}
                  {move.lotNo ? ` · ล็อต ${move.lotNo}` : ""}
                </span>
                <span className="flex items-center gap-3">
                  <span className="font-mono">{move.locationCode}</span>
                  <span
                    className={cn(
                      "font-semibold tabular-nums",
                      signed.className,
                    )}
                  >
                    {signed.text}
                  </span>
                </span>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}

function LinesTable({
  lines,
  showLocation,
  showProduct,
}: {
  lines: StockLine[];
  showLocation: boolean;
  showProduct: boolean;
}) {
  return (
    <div className="relative overflow-x-auto rounded-xl border border-border bg-card">
      <table
        className="w-full min-w-[36rem] text-left text-[14px]"
        data-testid="card-lines"
      >
        <caption className="sr-only">คงเหลือ</caption>
        <thead>
          <tr className="bg-muted text-[13px] font-semibold">
            {showProduct ? (
              <th scope="col" className="px-3 py-2.5">
                สินค้า
              </th>
            ) : null}
            {showLocation ? (
              <th scope="col" className="px-3 py-2.5">
                ตำแหน่ง
              </th>
            ) : null}
            <th scope="col" className="px-3 py-2.5">
              ล็อต
            </th>
            <th scope="col" className="px-3 py-2.5">
              BBD
            </th>
            <th scope="col" className="px-3 py-2.5 text-right">
              คงเหลือ
            </th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line, index) => {
            const state = expiryState(line.daysToExpiry);
            return (
              <tr
                key={index}
                className={cn(
                  "border-t border-border",
                  state === "expired" && "bg-danger-soft",
                  state === "soon" && "bg-warning-soft",
                )}
              >
                {showProduct ? (
                  <td className="px-3 py-2.5">
                    <span className="font-mono font-semibold whitespace-nowrap">
                      {line.sku}
                    </span>{" "}
                    {line.productName}
                  </td>
                ) : null}
                {showLocation ? (
                  <td className="px-3 py-2.5 font-mono whitespace-nowrap">
                    {line.warehouseCode} / {line.locationCode}
                  </td>
                ) : null}
                <td className="px-3 py-2.5 font-mono">{line.lotNo ?? "-"}</td>
                <td className="px-3 py-2.5">{formatBbd(line.expiryDate)}</td>
                <td className="px-3 py-2.5 text-right font-semibold tabular-nums">
                  {line.onHand.toLocaleString("th-TH")} {line.unit}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
