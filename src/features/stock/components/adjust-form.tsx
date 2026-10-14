"use client";

import { MinusIcon, PlusIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  FormField,
  FormMessage,
  NativeSelect,
} from "@/components/form-controls";
import { ResultBand } from "@/components/scan-layout";
import { ScanInput, useScanCompletion } from "@/components/scan-input";
import { Button } from "@/components/ui/button";
import { useOnline } from "@/lib/realtime/online";
import { Input } from "@/components/ui/input";
import {
  adjustStockAction,
  listLotsAction,
  lookupLocationAction,
  lookupProductAction,
  stockAtAction,
} from "@/features/stock/actions";
import { useRequestKey } from "@/features/stock/hooks";
import {
  REASON_CODES,
  REASON_LABELS,
  type ReasonCode,
} from "@/features/stock/schemas";
import type {
  LocationMatch,
  ProductMatch,
  StockRow,
} from "@/features/stock/types";
import { formatBbd } from "@/lib/dates";
import { ERROR_MESSAGES, type ActionError } from "@/lib/errors";
import { feedback } from "@/lib/feedback";
import { parseScan } from "@/lib/qr";
import { cn } from "@/lib/utils";

type Band = {
  tone: "success" | "danger" | "warning";
  text: string;
  detail?: string;
};
type Lot = { id: string; lotNo: string; expiryDate: string | null };

function describeError(error: ActionError): Band {
  return { tone: "danger", text: error.message, detail: error.detail };
}

// Adjust stock with a reason (docs/phase-2 B5): pick the product, location and lot, see the
// current on-hand, enter +/- and a reason, and confirm the resulting balance. A change above the
// threshold needs an admin with MFA: staff see the explanation instead of a failing button.
export function AdjustForm({
  threshold,
  canExceedThreshold,
  initialCode = "",
}: {
  threshold: number;
  canExceedThreshold: boolean;
  // A product code to open straight away (the "ปรับยอด" link of a stock row).
  initialCode?: string;
}) {
  const [product, setProduct] = useState<ProductMatch | null>(null);
  const online = useOnline();
  const [choices, setChoices] = useState<ProductMatch[] | null>(null);
  const [rows, setRows] = useState<StockRow[]>([]);
  const [lots, setLots] = useState<Lot[]>([]);
  const [location, setLocation] = useState<{ id: string; code: string } | null>(
    null,
  );
  const [lotId, setLotId] = useState<string | null>(null);
  const [sign, setSign] = useState<1 | -1>(-1);
  const [qty, setQty] = useState("");
  const [reasonCode, setReasonCode] = useState<ReasonCode | "">("");
  const [note, setNote] = useState("");
  const [serialsText, setSerialsText] = useState("");
  const [band, setBand] = useState<Band | null>(null);
  const { resetKey, scanCompleted } = useScanCompletion();
  const [busy, setBusy] = useState(false);
  const { keyFor, done } = useRequestKey();
  const fadeTimer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(fadeTimer.current), []);

  const show = useCallback(
    (next: Band | null) => {
      window.clearTimeout(fadeTimer.current);
      setBand(next);
      if (next?.tone === "success" || next?.tone === "danger") scanCompleted();
      if (next?.tone === "success") {
        fadeTimer.current = window.setTimeout(() => setBand(null), 6000);
      }
    },
    [scanCompleted],
  );

  const loadProduct = useCallback(
    async (match: ProductMatch) => {
      setChoices(null);
      const [stock, lotList] = await Promise.all([
        stockAtAction({ productId: match.id }),
        listLotsAction({ productId: match.id }),
      ]);
      if (!stock.ok) {
        feedback("error");
        show(describeError(stock.error));
        return;
      }
      setProduct(match);
      setRows(stock.data);
      setLots(lotList.ok ? lotList.data : []);
      setLocation(null);
      setLotId(null);
      setQty("");
      setReasonCode("");
      setNote("");
      setSerialsText("");
      feedback("success");
      show(null);
    },
    [show],
  );

  const handleScan = useCallback(
    async (code: string) => {
      const parsed = parseScan(code);
      if (parsed.kind === "location") {
        if (!product) {
          feedback("error");
          show({ tone: "danger", text: "สแกนสินค้าก่อน แล้วค่อยเลือกตำแหน่ง" });
          return;
        }
        const result = await lookupLocationAction({ code, warehouseId: null });
        if (!result.ok || !result.data) {
          feedback("error");
          show({ tone: "danger", text: "ไม่พบตำแหน่งนี้ในระบบ" });
          return;
        }
        const found: LocationMatch = result.data;
        if (!found.isActive) {
          feedback("error");
          show({
            tone: "danger",
            text: `ตำแหน่ง ${found.code} ถูกปิดใช้งานอยู่`,
          });
          return;
        }
        setLocation({ id: found.id, code: found.code });
        setLotId(null);
        feedback("success");
        show(null);
        return;
      }
      if (parsed.kind === "order" || parsed.kind === "serial") {
        feedback("error");
        show({
          tone: "danger",
          text: "รหัสนี้ใช้ในหน้านี้ไม่ได้ กรุณาสแกนสินค้าหรือตำแหน่ง",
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
        show({ tone: "danger", text: "ไม่พบสินค้านี้ในระบบ", detail: code });
        return;
      }
      if (result.data.length > 1) {
        setProduct(null);
        setChoices(result.data);
        feedback("warning");
        show({ tone: "warning", text: "พบสินค้าหลายรายการ กรุณาเลือก" });
        return;
      }
      await loadProduct(result.data[0] as ProductMatch);
    },
    [product, show, loadProduct],
  );

  const openedInitial = useRef(false);
  useEffect(() => {
    if (openedInitial.current || initialCode === "") return;
    openedInitial.current = true;
    void handleScan(initialCode);
  }, [initialCode, handleScan]);

  const qtyNumber = /^[0-9]{1,7}$/.test(qty) ? Number(qty) : 0;
  const change = sign * qtyNumber;
  const current =
    rows.find((row) => row.locationId === location?.id && row.lotId === lotId)
      ?.onHand ?? 0;
  const resulting = current + change;
  const needsLot = product?.trackLots ?? false;
  const trackSerial = product?.trackSerial ?? false;
  const serialList = serialsText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");
  const overThreshold = Math.abs(change) > threshold && !canExceedThreshold;
  const noteOk = reasonCode !== "other" || note.trim().length >= 5;

  const canSave =
    !busy &&
    product !== null &&
    location !== null &&
    (!needsLot || lotId !== null) &&
    qtyNumber >= 1 &&
    reasonCode !== "" &&
    noteOk &&
    resulting >= 0 &&
    !overThreshold &&
    (!trackSerial || serialList.length === qtyNumber);

  async function save() {
    if (!canSave || !product || !location) return;
    setBusy(true);
    const request = {
      productId: product.id,
      locationId: location.id,
      lotId,
      qtyChange: change,
      reasonCode,
      reasonNote: note.trim() || null,
      serials: trackSerial ? serialList : undefined,
    };
    const result = await adjustStockAction({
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
      text: `ปรับยอด ${change > 0 ? "+" : "−"}${Math.abs(change).toLocaleString("th-TH")} ${product.unit} · คงเหลือ ${result.data.balanceAfter.toLocaleString("th-TH")}`,
      detail: result.data.damagedMoved
        ? "ย้ายของเสียเข้าตำแหน่ง DAMAGED ให้แล้ว"
        : `${product.sku} · ${location.code}`,
    });
    // Reload what is on hand so the next adjustment starts from the server's numbers.
    const stock = await stockAtAction({ productId: product.id });
    if (stock.ok) setRows(stock.data);
    setQty("");
    setNote("");
    setSerialsText("");
    setReasonCode("");
  }

  return (
    <div className="flex max-w-2xl flex-col gap-5">
      <ScanInput
        resetKey={resetKey}
        onScan={handleScan}
        label="สแกนหรือค้นหาสินค้า (แล้วสแกนตำแหน่ง L-… ถ้าต้องการ)"
      />

      {band ? (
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
      ) : null}

      {choices ? (
        <ul className="flex flex-col gap-2" aria-label="เลือกสินค้า">
          {choices.map((choice) => (
            <li key={choice.id}>
              <Button
                type="button"
                variant="secondary"
                className="h-14 w-full justify-start"
                onClick={() => loadProduct(choice)}
              >
                <span className="font-mono">{choice.sku}</span>
                <span className="truncate">{choice.name}</span>
              </Button>
            </li>
          ))}
        </ul>
      ) : null}

      {product ? (
        <div className="flex flex-col gap-5" data-testid="adjust-form">
          <div className="rounded-md border border-border bg-card p-3">
            <p
              className="font-mono text-base font-semibold"
              data-testid="product-sku"
            >
              {product.sku}
            </p>
            <p className="text-base">{product.name}</p>
          </div>

          <section className="flex flex-col gap-2" aria-label="ตำแหน่งและล็อต">
            <h2 className="text-lg font-semibold">ตำแหน่งและล็อต</h2>
            {rows.length === 0 ? (
              <p className="text-base text-muted-foreground">
                สินค้านี้ยังไม่มีสต็อก สแกนตำแหน่ง (L-…) เพื่อเลือกที่จะปรับยอด
              </p>
            ) : (
              <ul className="flex flex-col gap-2">
                {rows.map((row) => {
                  const selected =
                    location?.id === row.locationId && lotId === row.lotId;
                  return (
                    <li key={`${row.locationId}-${row.lotId ?? ""}`}>
                      <button
                        type="button"
                        aria-pressed={selected}
                        onClick={() => {
                          setLocation({
                            id: row.locationId,
                            code: row.locationCode,
                          });
                          setLotId(row.lotId);
                        }}
                        className={cn(
                          "flex min-h-12 w-full items-center justify-between gap-2 rounded-md border px-3 text-left text-base",
                          selected
                            ? "border-primary bg-primary-soft font-semibold"
                            : "border-border bg-card",
                        )}
                      >
                        <span>
                          <span className="font-mono">{row.locationCode}</span>
                          {" · "}
                          <span className="font-mono">
                            {row.lotNo ?? "ไม่มีล็อต"}
                          </span>
                          {row.expiryDate
                            ? ` · BBD ${formatBbd(row.expiryDate)}`
                            : ""}
                        </span>
                        <span className="tabular-nums">
                          มี {row.onHand.toLocaleString("th-TH")}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            {location && !rows.some((row) => row.locationId === location.id) ? (
              <p className="text-base">
                ตำแหน่งที่เลือก:{" "}
                <span className="font-mono font-semibold">{location.code}</span>{" "}
                (ยังไม่มีสต็อกสินค้านี้)
              </p>
            ) : null}
            {needsLot &&
            location &&
            !rows.some(
              (row) => row.locationId === location.id && row.lotId === lotId,
            ) ? (
              <FormField label="เลือกล็อต" htmlFor="adjust-lot" required>
                <NativeSelect
                  id="adjust-lot"
                  value={lotId ?? ""}
                  onChange={(event) => setLotId(event.target.value || null)}
                >
                  <option value="">เลือกล็อต</option>
                  {lots.map((lot) => (
                    <option key={lot.id} value={lot.id}>
                      {lot.lotNo}
                      {lot.expiryDate
                        ? ` · BBD ${formatBbd(lot.expiryDate)}`
                        : ""}
                    </option>
                  ))}
                </NativeSelect>
              </FormField>
            ) : null}
          </section>

          {location ? (
            <p className="text-lg" data-testid="adjust-current">
              ยอดคงเหลือตอนนี้:{" "}
              <strong className="tabular-nums">
                {current.toLocaleString("th-TH")}
              </strong>{" "}
              {product.unit}
            </p>
          ) : null}

          <section className="flex flex-col gap-2" aria-label="จำนวนที่ปรับ">
            <h2 className="text-lg font-semibold">จำนวนที่ปรับ</h2>
            <div className="flex items-center gap-2">
              <div className="flex" role="group" aria-label="เพิ่มหรือลด">
                <button
                  type="button"
                  aria-pressed={sign === 1}
                  onClick={() => setSign(1)}
                  className={cn(
                    "flex min-h-14 items-center gap-1 rounded-l-md border px-4 text-base font-semibold",
                    sign === 1
                      ? "border-foreground bg-success text-success-foreground"
                      : "border-border bg-card",
                  )}
                >
                  <PlusIcon className="size-5" aria-hidden="true" />
                  เพิ่ม
                </button>
                <button
                  type="button"
                  aria-pressed={sign === -1}
                  onClick={() => setSign(-1)}
                  className={cn(
                    "flex min-h-14 items-center gap-1 rounded-r-md border px-4 text-base font-semibold",
                    sign === -1
                      ? "border-foreground bg-danger text-danger-foreground"
                      : "border-border bg-card",
                  )}
                >
                  <MinusIcon className="size-5" aria-hidden="true" />
                  ลด
                </button>
              </div>
              <Input
                aria-label="จำนวนที่ปรับ"
                inputMode="numeric"
                inputSize="lg"
                className="w-40 text-center text-3xl font-bold tabular-nums"
                value={qty}
                onChange={(event) =>
                  setQty(event.target.value.replace(/[^0-9]/g, "").slice(0, 7))
                }
                autoComplete="off"
              />
            </div>
            {location && qtyNumber > 0 ? (
              <p
                className={cn(
                  "text-lg font-semibold",
                  resulting < 0 && "text-danger",
                )}
                data-testid="adjust-resulting"
              >
                ยอดหลังปรับ:{" "}
                <span className="tabular-nums">
                  {resulting.toLocaleString("th-TH")}
                </span>{" "}
                {product.unit}
                {resulting < 0 ? " (ติดลบไม่ได้)" : ""}
              </p>
            ) : null}
            {overThreshold ? (
              <FormMessage>
                {ERROR_MESSAGES.ADJUSTMENT_REQUIRES_ADMIN} (เกณฑ์ปัจจุบัน{" "}
                {threshold.toLocaleString("th-TH")} ชิ้นต่อครั้ง)
              </FormMessage>
            ) : null}
          </section>

          <FormField label="เหตุผล" htmlFor="adjust-reason" required>
            <NativeSelect
              id="adjust-reason"
              value={reasonCode}
              onChange={(event) =>
                setReasonCode(event.target.value as ReasonCode | "")
              }
            >
              <option value="">เลือกเหตุผล</option>
              {REASON_CODES.map((code) => (
                <option key={code} value={code}>
                  {REASON_LABELS[code]}
                </option>
              ))}
            </NativeSelect>
          </FormField>
          {reasonCode === "damaged" && sign === -1 ? (
            <p className="text-sm text-muted-foreground">
              ระบบจะย้ายจำนวนนี้ไปไว้ที่ตำแหน่ง DAMAGED ของคลังให้อัตโนมัติ
            </p>
          ) : null}
          <FormField
            label="หมายเหตุ"
            htmlFor="adjust-note"
            required={reasonCode === "other"}
            hint={reasonCode === "other" ? "อย่างน้อย 5 ตัวอักษร" : undefined}
          >
            <Input
              id="adjust-note"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              autoComplete="off"
            />
          </FormField>

          {trackSerial ? (
            <FormField
              label={`Serial (บรรทัดละ 1 ชิ้น · ${serialList.length.toLocaleString("th-TH")} จาก ${qtyNumber.toLocaleString("th-TH")})`}
              htmlFor="adjust-serials"
            >
              <textarea
                id="adjust-serials"
                rows={3}
                className="w-full rounded-md border border-input bg-card p-3 font-mono text-base"
                value={serialsText}
                onChange={(event) => setSerialsText(event.target.value)}
              />
            </FormField>
          ) : null}

          <Button
            type="button"
            className="h-16 w-full text-lg"
            disabled={!canSave || !online}
            onClick={save}
            data-testid="adjust-confirm"
          >
            {busy ? "กำลังบันทึก…" : "ยืนยันปรับยอด"}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
