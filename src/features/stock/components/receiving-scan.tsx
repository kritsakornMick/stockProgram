"use client";

import { MinusIcon, PlusIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { CostField } from "@/components/cost-field";
import { FormField } from "@/components/form-controls";
import { ResultBand, ScanLayout } from "@/components/scan-layout";
import { ScanInput, useScanCompletion } from "@/components/scan-input";
import { Button } from "@/components/ui/button";
import { useFeatures } from "@/components/features-provider";
import { useOnline } from "@/lib/realtime/online";
import { Input } from "@/components/ui/input";
import {
  lookupLocationAction,
  lookupProductAction,
  receiveStockAction,
} from "@/features/stock/actions";
import { useRequestKey } from "@/features/stock/hooks";
import { UnknownBarcodePanel } from "@/features/stock/components/unknown-barcode-panel";
import type { ProductMatch } from "@/features/stock/types";
import type { ActionError } from "@/lib/errors";
import { feedback } from "@/lib/feedback";
import { formatAmount } from "@/lib/money";
import { parseScan } from "@/lib/qr";
import { describeEntry } from "@/lib/uom";
import { cn } from "@/lib/utils";

export type ExpectedInfo = {
  productId: string;
  sku: string;
  lotNo: string | null;
  expiryDate: string | null;
  expectedQty: number;
  unitCost: number | null;
};

type Band = {
  tone: "success" | "danger" | "warning";
  text: string;
  detail?: string;
};

type Entry = {
  qty: string;
  uom: string;
  lotNo: string;
  expiryDate: string;
  serialsText: string;
  generate: boolean;
  note: string;
  // THB per costUom (the base unit or a pack), as typed; empty = the standard cost applies.
  cost: string;
  costUom: string;
};

const EMPTY_ENTRY: Entry = {
  qty: "",
  uom: "",
  lotNo: "",
  expiryDate: "",
  serialsText: "",
  generate: false,
  note: "",
  cost: "",
  costUom: "",
};

function describeError(error: ActionError): Band {
  return { tone: "danger", text: error.message, detail: error.detail };
}

// The receiving screen (docs/phase-2 B2). Scan a location (L-...) to change where goods go,
// scan a product, enter the quantity (EA or a pack size), the lot and BBD if the product has
// them, and save. A wrong customer stops with a red error; a product that is not on the invoice
// needs an explicit confirmation. Stock numbers shown are always the ones the server returns.
export function ReceivingScan({
  receipt,
  defaultLocation,
  expected,
}: {
  receipt: {
    id: string;
    receiptNo: string;
    customerId: string;
    customerCode: string;
    warehouseId: string;
    status: "open" | "closed";
  };
  defaultLocation: { id: string; code: string } | null;
  expected: ExpectedInfo[];
}) {
  const router = useRouter();
  const online = useOnline();
  const features = useFeatures();
  const [location, setLocation] = useState(defaultLocation);
  const [product, setProduct] = useState<ProductMatch | null>(null);
  const [choices, setChoices] = useState<ProductMatch[] | null>(null);
  const [entry, setEntry] = useState<Entry>(EMPTY_ENTRY);
  const [confirmedUnexpected, setConfirmedUnexpected] = useState(false);
  // A barcode the system does not know: link it to a product or create the product (D5).
  const [unknownCode, setUnknownCode] = useState<string | null>(null);
  const [band, setBand] = useState<Band | null>(null);
  const { resetKey, scanCompleted } = useScanCompletion();
  const [busy, setBusy] = useState(false);
  const [printSerials, setPrintSerials] = useState<string[]>([]);
  const { keyFor, done } = useRequestKey();
  const qtyRef = useRef<HTMLInputElement>(null);
  const fadeTimer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(fadeTimer.current), []);

  const show = useCallback(
    (next: Band | null) => {
      window.clearTimeout(fadeTimer.current);
      setBand(next);
      if (next?.tone === "success" || next?.tone === "danger") scanCompleted();
      // The success band fades after 1.5 seconds; errors stay until the next scan (DESIGN §5.2).
      if (next?.tone === "success") {
        fadeTimer.current = window.setTimeout(() => setBand(null), 4000);
      }
    },
    [scanCompleted],
  );

  const productExpected = product
    ? expected.filter((line) => line.productId === product.id)
    : [];
  const hasExpectedList = expected.length > 0;
  const isUnexpected =
    product !== null && hasExpectedList && productExpected.length === 0;

  const selectProduct = useCallback(
    (match: ProductMatch) => {
      setChoices(null);
      setUnknownCode(null);
      if (!match.isActive) {
        feedback("error");
        show({ tone: "danger", text: `สินค้า ${match.sku} ถูกปิดใช้งานอยู่` });
        return;
      }
      const lines = expected.filter((line) => line.productId === match.id);
      const single = lines.length === 1 ? lines[0] : undefined;
      setProduct(match);
      setConfirmedUnexpected(false);
      setEntry({
        ...EMPTY_ENTRY,
        uom: match.matchedUom ?? match.unit,
        lotNo: match.trackLots && features.lots ? (single?.lotNo ?? "") : "",
        expiryDate:
          match.trackExpiry && features.lots ? (single?.expiryDate ?? "") : "",
        // The cost field starts with the cost of the invoice line, else the standard cost.
        cost: prefilledCost(lines, match.standardCost),
        costUom: match.unit,
      });
      if (hasExpectedList && lines.length === 0) {
        feedback("warning");
        show({
          tone: "warning",
          text: "ไม่อยู่ในรายการ Invoice",
          detail: "ถ้าต้องการรับสินค้านี้จริง ให้กดยืนยันก่อนบันทึก",
        });
      } else {
        feedback("success");
        show(null);
      }
      window.setTimeout(() => qtyRef.current?.focus(), 50);
    },
    [expected, hasExpectedList, show, features.lots],
  );

  const handleScan = useCallback(
    async (code: string) => {
      if (receipt.status !== "open") return;
      const parsed = parseScan(code);

      if (parsed.kind === "location") {
        const result = await lookupLocationAction({
          code,
          warehouseId: receipt.warehouseId,
        });
        if (!result.ok) {
          feedback("error");
          show(describeError(result.error));
          return;
        }
        const found = result.data;
        if (!found) {
          feedback("error");
          show({ tone: "danger", text: "ไม่พบตำแหน่งนี้ในคลังของใบรับ" });
        } else if (!found.isActive) {
          feedback("error");
          show({
            tone: "danger",
            text: `ตำแหน่ง ${found.code} ถูกปิดใช้งานอยู่`,
          });
        } else if (found.kind !== "storage" && found.kind !== "receiving") {
          feedback("error");
          show({
            tone: "danger",
            text: `รับเข้าที่ตำแหน่ง ${found.code} ไม่ได้ (ต้องเป็นตำแหน่งจัดเก็บหรือรับเข้า)`,
          });
        } else {
          setLocation({ id: found.id, code: found.code });
          feedback("success");
          show({ tone: "success", text: `ตำแหน่งรับเข้า: ${found.code}` });
        }
        return;
      }

      if (parsed.kind === "order" || parsed.kind === "serial") {
        feedback("error");
        show({
          tone: "danger",
          text: "รหัสนี้ใช้ในหน้ารับสินค้าไม่ได้ กรุณาสแกนสินค้าหรือตำแหน่ง",
        });
        return;
      }

      const result = await lookupProductAction({ code, customerId: null });
      if (!result.ok) {
        feedback("error");
        show(describeError(result.error));
        return;
      }
      if (result.data.length === 0) {
        feedback("error");
        // A real barcode (EAN, ITF-14 ...) can be remembered; an app QR code that matches nothing
        // cannot.
        if (parsed.kind === "barcode" || parsed.kind === "unknown") {
          setProduct(null);
          setUnknownCode(code);
          show({
            tone: "warning",
            text: "ไม่รู้จักบาร์โค้ดนี้",
            detail: "ผูกกับสินค้าที่มีอยู่ หรือสร้างสินค้าใหม่ได้ด้านล่าง",
          });
          return;
        }
        show({ tone: "danger", text: "ไม่พบสินค้านี้ในระบบ", detail: code });
        return;
      }
      const mine = result.data.filter(
        (match) => match.customerId === receipt.customerId,
      );
      if (mine.length === 0) {
        feedback("error");
        const other = result.data[0];
        show({
          tone: "danger",
          text: `สินค้านี้เป็นของ ${other?.customerCode ?? "เจ้าของอื่น"} ไม่ใช่ของใบรับนี้ (${receipt.customerCode})`,
          detail: other ? `${other.sku} · ${other.name}` : undefined,
        });
        return;
      }
      if (mine.length > 1) {
        setProduct(null);
        setChoices(mine);
        feedback("warning");
        show({ tone: "warning", text: "พบสินค้าหลายรายการ กรุณาเลือก" });
        return;
      }
      selectProduct(mine[0] as ProductMatch);
    },
    [receipt, selectProduct, show],
  );

  const pack = product?.uoms.find((uom) => uom.uom === entry.uom) ?? null;
  const perUnit = pack?.qtyPerUnit ?? 1;
  const qtyNumber = /^[0-9]{1,7}$/.test(entry.qty) ? Number(entry.qty) : 0;
  const serialList = entry.serialsText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");

  const trackSerial = (product?.trackSerial ?? false) && features.serials;
  const qtyEa = qtyNumber * perUnit;
  const canSave =
    product !== null &&
    location !== null &&
    qtyNumber >= 1 &&
    !busy &&
    receipt.status === "open" &&
    (!isUnexpected || confirmedUnexpected) &&
    (!(product.trackLots && features.lots) || entry.lotNo.trim() !== "") &&
    (!(product.trackExpiry && features.lots) || entry.expiryDate !== "") &&
    (!trackSerial || entry.generate || serialList.length === qtyEa);

  async function save() {
    if (!product || !location || !canSave) return;
    setBusy(true);
    const request = {
      receiptId: receipt.id,
      productId: product.id,
      locationId: location.id,
      qty: qtyNumber,
      uom: entry.uom === product.unit ? null : entry.uom,
      lotNo: product.trackLots && features.lots ? entry.lotNo.trim() : null,
      expiryDate:
        product.trackExpiry && features.lots ? entry.expiryDate : null,
      note: entry.note.trim() || null,
      serials: trackSerial && !entry.generate ? serialList : undefined,
      generateSerials: trackSerial && entry.generate,
      unitCost: entry.cost.trim() === "" ? null : entry.cost.trim(),
      costUom:
        entry.cost.trim() === "" || entry.costUom === product.unit
          ? null
          : entry.costUom,
    };
    const result = await receiveStockAction({
      ...request,
      idempotencyKey: keyFor(JSON.stringify(request)),
    });
    setBusy(false);
    if (!result.ok) {
      feedback("error");
      show(describeError(result.error));
      return;
    }
    done();
    feedback("success");
    show({
      tone: "success",
      text: `+${result.data.qtyEa.toLocaleString("th-TH")} ${product.unit}${
        result.data.valueChange === null
          ? " · ไม่มีต้นทุน"
          : ` · ${formatAmount(result.data.valueChange)} บาท`
      } · คงเหลือ ${result.data.balanceAfter.toLocaleString("th-TH")}`,
      detail:
        result.data.serials.length > 0
          ? `Serial: ${result.data.serials.slice(0, 5).join(", ")}${result.data.serials.length > 5 ? " ..." : ""}`
          : `${product.sku} · ${location.code}`,
    });
    setPrintSerials(
      entry.generate && result.data.serials.length > 0
        ? result.data.serials
        : [],
    );
    setProduct(null);
    setEntry(EMPTY_ENTRY);
    router.refresh();
  }

  const closed = receipt.status !== "open";

  return (
    <ScanLayout
      context={`ใบรับ ${receipt.receiptNo}`}
      chip={location?.code ?? "ไม่มีตำแหน่ง"}
      scanInput={
        <ScanInput
          resetKey={resetKey}
          onScan={handleScan}
          disabled={closed}
          label="สแกนสินค้า (หรือสแกนตำแหน่ง L-… เพื่อเปลี่ยนที่รับเข้า)"
        />
      }
      result={band ? <BandView band={band} /> : null}
      action={
        product ? (
          <Button
            type="button"
            size="lg"
            className="h-16 w-full text-lg"
            disabled={!canSave || !online}
            onClick={save}
            data-testid="receive-save"
          >
            {busy ? "กำลังบันทึก…" : "บันทึกรับเข้า"}
          </Button>
        ) : null
      }
    >
      {printSerials.length > 0 ? (
        <Link
          href={`/labels/serials?numbers=${printSerials.slice(0, 200).join(",")}`}
          prefetch={false}
          className="inline-flex min-h-12 w-fit items-center rounded-full border border-border bg-secondary px-4 text-base font-semibold text-secondary-foreground shadow-[0_2px_8px_rgb(26_26_26/0.12)] hover:bg-primary-soft"
          data-testid="print-serials"
        >
          พิมพ์ฉลาก Serial {printSerials.length.toLocaleString("th-TH")} ดวง
        </Link>
      ) : null}
      {closed ? (
        <p className="rounded-md bg-muted p-3 text-base">
          ใบรับนี้ปิดแล้ว รับสินค้าเพิ่มไม่ได้
        </p>
      ) : null}

      {choices ? (
        <ul className="flex flex-col gap-2" aria-label="เลือกสินค้า">
          {choices.map((choice) => (
            <li key={choice.id}>
              <Button
                type="button"
                variant="secondary"
                className="h-14 w-full justify-start"
                onClick={() => selectProduct(choice)}
              >
                <span className="font-mono">{choice.sku}</span>
                <span className="truncate">{choice.name}</span>
              </Button>
            </li>
          ))}
        </ul>
      ) : null}

      {unknownCode ? (
        <UnknownBarcodePanel
          key={unknownCode}
          code={unknownCode}
          customerId={receipt.customerId}
          onResolved={selectProduct}
          onCancel={() => setUnknownCode(null)}
        />
      ) : null}

      {product ? (
        <div className="flex flex-col gap-4" data-testid="receive-form">
          <div className="rounded-md border border-border bg-card p-3">
            <p
              className="font-mono text-base font-semibold"
              data-testid="product-sku"
            >
              {product.sku}
            </p>
            <p className="text-base">{product.name}</p>
            <p className="text-sm text-muted-foreground">
              {product.customerCode}
              {productExpected.length > 0
                ? ` · ตาม Invoice ${productExpected
                    .map((line) => line.expectedQty.toLocaleString("th-TH"))
                    .join(" + ")} ${product.unit}`
                : ""}
            </p>
          </div>

          {isUnexpected ? (
            <div className="flex flex-col gap-2 rounded-md border border-border bg-warning-soft p-3 text-warning-soft-foreground">
              <p className="text-base font-semibold">ไม่อยู่ในรายการ Invoice</p>
              <label className="flex min-h-12 items-center gap-3 text-base">
                <input
                  type="checkbox"
                  className="size-6 accent-foreground"
                  checked={confirmedUnexpected}
                  onChange={(event) =>
                    setConfirmedUnexpected(event.target.checked)
                  }
                />
                ยืนยันรับสินค้านี้ แม้ไม่อยู่ในรายการ
              </label>
            </div>
          ) : null}

          <div className="flex flex-col gap-2">
            <label htmlFor="receive-qty" className="text-base font-semibold">
              จำนวน
            </label>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                className="size-16"
                aria-label="ลดจำนวน"
                onClick={() =>
                  setEntry((value) => ({
                    ...value,
                    qty: String(Math.max(qtyNumber - 1, 0) || ""),
                  }))
                }
              >
                <MinusIcon aria-hidden="true" />
              </Button>
              <Input
                id="receive-qty"
                ref={qtyRef}
                inputMode="numeric"
                inputSize="lg"
                className="flex-1 text-center text-[56px] leading-none font-bold tabular-nums"
                value={entry.qty}
                onChange={(event) =>
                  setEntry((value) => ({
                    ...value,
                    qty: event.target.value.replace(/[^0-9]/g, "").slice(0, 7),
                  }))
                }
                autoComplete="off"
              />
              <Button
                type="button"
                variant="secondary"
                className="size-16"
                aria-label="เพิ่มจำนวน"
                onClick={() =>
                  setEntry((value) => ({
                    ...value,
                    qty: String(qtyNumber + 1),
                  }))
                }
              >
                <PlusIcon aria-hidden="true" />
              </Button>
            </div>
            <div
              className="flex flex-wrap items-center gap-2"
              role="group"
              aria-label="หน่วย"
            >
              {[{ uom: product.unit, qtyPerUnit: 1 }, ...product.uoms].map(
                (option) => (
                  <button
                    key={option.uom}
                    type="button"
                    aria-pressed={entry.uom === option.uom}
                    onClick={() =>
                      setEntry((value) => ({ ...value, uom: option.uom }))
                    }
                    className={cn(
                      "min-h-12 rounded-full border px-4 text-base font-semibold",
                      entry.uom === option.uom
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-card",
                    )}
                  >
                    {option.uom}
                    {option.qtyPerUnit > 1
                      ? ` ×${option.qtyPerUnit.toLocaleString("th-TH")}`
                      : ""}
                  </button>
                ),
              )}
              {pack && qtyNumber > 0 ? (
                <span
                  className="text-base font-semibold tabular-nums"
                  data-testid="entry-ea"
                >
                  {describeEntry(
                    qtyNumber,
                    pack.uom,
                    pack.qtyPerUnit,
                    product.unit,
                  )}
                </span>
              ) : null}
            </div>
          </div>

          {product.trackLots && features.lots ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label="เลขล็อต" htmlFor="receive-lot" required>
                <Input
                  id="receive-lot"
                  inputSize="lg"
                  value={entry.lotNo}
                  onChange={(event) =>
                    setEntry((value) => ({
                      ...value,
                      lotNo: event.target.value,
                    }))
                  }
                  autoComplete="off"
                />
              </FormField>
              {product.trackExpiry && features.lots ? (
                <FormField
                  label="BBD / วันหมดอายุ"
                  htmlFor="receive-expiry"
                  required
                >
                  <Input
                    id="receive-expiry"
                    inputSize="lg"
                    type="date"
                    value={entry.expiryDate}
                    onChange={(event) =>
                      setEntry((value) => ({
                        ...value,
                        expiryDate: event.target.value,
                      }))
                    }
                  />
                </FormField>
              ) : null}
              {productExpected.length > 1 ? (
                <div className="flex flex-wrap gap-2 sm:col-span-2">
                  {productExpected.map((line) => (
                    <Button
                      key={`${line.lotNo}-${line.expiryDate}`}
                      type="button"
                      variant="secondary"
                      onClick={() =>
                        setEntry((value) => ({
                          ...value,
                          lotNo: line.lotNo ?? value.lotNo,
                          expiryDate: line.expiryDate ?? value.expiryDate,
                        }))
                      }
                    >
                      ใช้ล็อต {line.lotNo ?? "-"}
                    </Button>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          <CostField
            id="receive-cost"
            value={entry.cost}
            uom={entry.costUom}
            baseUnit={product.unit}
            options={product.uoms}
            onChange={(cost) => setEntry((value) => ({ ...value, cost }))}
            onUomChange={(costUom) =>
              setEntry((value) => ({ ...value, costUom }))
            }
            hint="ถ้าไม่กรอก ระบบใช้ต้นทุนมาตรฐานของสินค้า (ถ้ามี) การรับสินค้าไม่ต้องมีต้นทุนก็ได้"
          />

          {trackSerial ? (
            <div className="flex flex-col gap-2">
              <label className="flex min-h-12 items-center gap-3 text-base">
                <input
                  type="checkbox"
                  className="size-6 accent-foreground"
                  checked={entry.generate}
                  onChange={(event) =>
                    setEntry((value) => ({
                      ...value,
                      generate: event.target.checked,
                    }))
                  }
                />
                ให้ระบบสร้าง Serial ให้ (พิมพ์ฉลากภายหลัง)
              </label>
              {entry.generate ? null : (
                <FormField
                  label={`Serial จากผู้ผลิต (บรรทัดละ 1 ชิ้น · ตอนนี้ ${serialList.length.toLocaleString("th-TH")} จาก ${qtyEa.toLocaleString("th-TH")})`}
                  htmlFor="receive-serials"
                >
                  <textarea
                    id="receive-serials"
                    rows={4}
                    className="w-full rounded-md border border-input bg-card p-3 font-mono text-base"
                    value={entry.serialsText}
                    onChange={(event) =>
                      setEntry((value) => ({
                        ...value,
                        serialsText: event.target.value,
                      }))
                    }
                  />
                </FormField>
              )}
            </div>
          ) : null}

          <FormField label="หมายเหตุ (ถ้ามี)" htmlFor="receive-note">
            <Input
              id="receive-note"
              value={entry.note}
              onChange={(event) =>
                setEntry((value) => ({ ...value, note: event.target.value }))
              }
              autoComplete="off"
            />
          </FormField>
        </div>
      ) : (
        <p className="text-base text-muted-foreground">
          สแกนสินค้าเพื่อเริ่มรับเข้าที่ตำแหน่ง {location?.code ?? "-"}
        </p>
      )}
    </ScanLayout>
  );
}

// The cost the field starts with: the invoice line's cost (when all lines agree), else the
// product's standard cost.
function prefilledCost(
  lines: ExpectedInfo[],
  standardCost: number | null,
): string {
  const costs = [
    ...new Set(
      lines.flatMap((line) => (line.unitCost === null ? [] : [line.unitCost])),
    ),
  ];
  if (costs.length === 1) return String(costs[0]);
  return standardCost === null ? "" : String(standardCost);
}

function BandView({ band }: { band: Band }) {
  return (
    <div data-testid="result-band">
      <ResultBand tone={band.tone}>
        <div className="flex flex-col">
          <span>{band.text}</span>
          {band.detail ? (
            <span className="text-base font-medium">{band.detail}</span>
          ) : null}
        </div>
      </ResultBand>
    </div>
  );
}
