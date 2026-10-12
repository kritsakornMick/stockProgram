"use client";

import { MinusIcon, PlusIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { FormField } from "@/components/form-controls";
import { ResultBand, ScanLayout } from "@/components/scan-layout";
import { ScanInput, useScanCompletion } from "@/components/scan-input";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { useOnline } from "@/lib/realtime/online";
import { Input } from "@/components/ui/input";
import {
  issueStockAction,
  lookupLocationAction,
  lookupProductAction,
  stockAtAction,
  suggestFefoAction,
} from "@/features/stock/actions";
import { useRequestKey } from "@/features/stock/hooks";
import type {
  FefoSuggestion,
  ProductMatch,
  StockRow,
} from "@/features/stock/types";
import { formatBbd } from "@/lib/dates";
import type { ActionError } from "@/lib/errors";
import { feedback } from "@/lib/feedback";
import { formatAmount } from "@/lib/money";
import { PriceField } from "@/components/price-field";
import { parseScan } from "@/lib/qr";
import { daysBetween } from "@/lib/report-dates";
import { describeEntry, expiryState } from "@/lib/uom";
import { cn } from "@/lib/utils";

type Band = {
  tone: "success" | "danger" | "warning";
  text: string;
  detail?: string;
};

function describeError(error: ActionError): Band {
  return { tone: "danger", text: error.message, detail: error.detail };
}

function daysToExpiry(expiry: string | null, today: string): number | null {
  return expiry ? daysBetween(today, expiry) : null;
}

function ExpiryTag({ days }: { days: number | null }) {
  const state = expiryState(days);
  if (state === "expired") return <StatusBadge status="expiry.expired" />;
  if (state === "soon") return <StatusBadge status="expiry.soon" />;
  return null;
}

// The goods issue screen (docs/phase-2 B3). Scan or search a product, enter the quantity, and the
// system shows the FEFO suggestion: lot, BBD and location per row, near-expiry lots in yellow.
// "ยืนยันตามที่แนะนำ" issues by FEFO (the server allocates again inside the transaction).
// "เลือกล็อตเอง" lets staff pick lots and locations; a choice that is not FEFO needs a reason.
export function IssueScan({
  issue,
  today,
  canOverrideExpired,
}: {
  issue: {
    id: string;
    issueNo: string;
    customerId: string;
    customerCode: string;
    warehouseId: string;
    status: "open" | "closed";
  };
  today: string;
  canOverrideExpired: boolean;
}) {
  const router = useRouter();
  const online = useOnline();
  const [product, setProduct] = useState<ProductMatch | null>(null);
  const [choices, setChoices] = useState<ProductMatch[] | null>(null);
  const [qty, setQty] = useState("");
  const [uom, setUom] = useState("");
  const [suggestion, setSuggestion] = useState<FefoSuggestion | null>(null);
  const [manual, setManual] = useState(false);
  const [stockRows, setStockRows] = useState<StockRow[]>([]);
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [locationFilter, setLocationFilter] = useState<{
    id: string;
    code: string;
  } | null>(null);
  const [reason, setReason] = useState("");
  const [serialsText, setSerialsText] = useState("");
  // THB per priceUom (the base unit or a pack), as typed; starts with the product's price.
  const [price, setPrice] = useState("");
  const [priceUom, setPriceUom] = useState("");
  const [band, setBand] = useState<Band | null>(null);
  const { resetKey, scanCompleted } = useScanCompletion();
  const [busy, setBusy] = useState(false);
  const { keyFor, done } = useRequestKey();
  const qtyRef = useRef<HTMLInputElement>(null);
  const fadeTimer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(fadeTimer.current), []);

  const show = useCallback(
    (next: Band | null) => {
      window.clearTimeout(fadeTimer.current);
      setBand(next);
      if (next?.tone === "success" || next?.tone === "danger") scanCompleted();
      if (next?.tone === "success") {
        fadeTimer.current = window.setTimeout(() => setBand(null), 4000);
      }
    },
    [scanCompleted],
  );

  const pack = product?.uoms.find((option) => option.uom === uom) ?? null;
  const perUnit = pack?.qtyPerUnit ?? 1;
  const qtyNumber = /^[0-9]{1,7}$/.test(qty) ? Number(qty) : 0;
  const qtyEa = qtyNumber * perUnit;
  const trackSerial = product?.trackSerial ?? false;
  const serialList = serialsText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");

  // Ask the server for the FEFO suggestion whenever product or quantity change.
  useEffect(() => {
    if (!product || qtyEa < 1) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      const result = await suggestFefoAction({
        issueId: issue.id,
        productId: product.id,
        qtyEa,
      });
      if (cancelled) return;
      if (result.ok) {
        setSuggestion(result.data);
      } else {
        setSuggestion(null);
        show(describeError(result.error));
      }
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [product, qtyEa, issue.id, show]);

  const selectProduct = useCallback(
    (match: ProductMatch) => {
      setChoices(null);
      if (!match.isActive) {
        feedback("error");
        show({ tone: "danger", text: `สินค้า ${match.sku} ถูกปิดใช้งานอยู่` });
        return;
      }
      setProduct(match);
      setQty("");
      setUom(match.matchedUom ?? match.unit);
      setPrice(match.sellingPrice === null ? "" : String(match.sellingPrice));
      setPriceUom(match.unit);
      setSuggestion(null);
      setManual(false);
      setPicked({});
      setReason("");
      setSerialsText("");
      setLocationFilter(null);
      feedback("success");
      show(null);
      window.setTimeout(() => qtyRef.current?.focus(), 50);
    },
    [show],
  );

  const openManual = useCallback(
    async (match: ProductMatch) => {
      const result = await stockAtAction({
        productId: match.id,
        warehouseId: issue.warehouseId,
      });
      if (!result.ok) {
        feedback("error");
        show(describeError(result.error));
        return;
      }
      setStockRows(result.data.filter((row) => row.locationKind !== "damaged"));
      setPicked({});
      setManual(true);
    },
    [issue.warehouseId, show],
  );

  const handleScan = useCallback(
    async (code: string) => {
      if (issue.status !== "open") return;
      const parsed = parseScan(code);

      if (parsed.kind === "location") {
        // Only meaningful while choosing lots by hand: show that location's stock.
        const result = await lookupLocationAction({
          code,
          warehouseId: issue.warehouseId,
        });
        if (!result.ok || !result.data) {
          feedback("error");
          show({ tone: "danger", text: "ไม่พบตำแหน่งนี้ในคลังของใบเบิก" });
          return;
        }
        if (!manual) {
          feedback("warning");
          show({
            tone: "warning",
            text: 'สแกนตำแหน่งได้เมื่อกด "เลือกล็อตเอง" แล้วเท่านั้น',
          });
          return;
        }
        setLocationFilter({ id: result.data.id, code: result.data.code });
        feedback("success");
        show({
          tone: "success",
          text: `แสดงสต็อกที่ตำแหน่ง ${result.data.code}`,
        });
        return;
      }
      if (parsed.kind === "order" || parsed.kind === "serial") {
        feedback("error");
        show({
          tone: "danger",
          text: "รหัสนี้ใช้ในหน้านี้ไม่ได้ กรุณาสแกนสินค้า",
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
      const mine = result.data.filter(
        (match) => match.customerId === issue.customerId,
      );
      if (mine.length === 0) {
        feedback("error");
        const other = result.data[0];
        show({
          tone: "danger",
          text: `สินค้านี้เป็นของ ${other?.customerCode ?? "เจ้าของอื่น"} ไม่ใช่ของใบเบิกนี้ (${issue.customerCode})`,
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
    [issue, manual, selectProduct, show],
  );

  // What the staff member picked by hand, as allocation rows.
  const pickedRows = stockRows
    .map((row) => ({
      row,
      qty: Number(picked[`${row.locationId}|${row.lotId ?? ""}`] ?? "0") || 0,
    }))
    .filter((item) => item.qty > 0);
  const pickedTotal = pickedRows.reduce((sum, item) => sum + item.qty, 0);
  const usesExpired = pickedRows.some(
    (item) =>
      expiryState(daysToExpiry(item.row.expiryDate, today)) === "expired",
  );

  // Compare by lot: the same lots in the same quantities are FEFO whatever the location.
  const suggestedByLot = new Map<string, number>();
  for (const row of suggestion?.rows ?? []) {
    suggestedByLot.set(
      row.lotId ?? "",
      (suggestedByLot.get(row.lotId ?? "") ?? 0) + row.qty,
    );
  }
  const pickedByLot = new Map<string, number>();
  for (const item of pickedRows) {
    pickedByLot.set(
      item.row.lotId ?? "",
      (pickedByLot.get(item.row.lotId ?? "") ?? 0) + item.qty,
    );
  }
  const differsFromFefo =
    suggestedByLot.size !== pickedByLot.size ||
    [...pickedByLot].some(
      ([lot, amount]) => suggestedByLot.get(lot) !== amount,
    );
  const reasonOk = reason.trim().length >= 5;

  async function submit(mode: "fefo" | "manual") {
    if (!product) return;
    setBusy(true);
    const request = {
      issueId: issue.id,
      productId: product.id,
      qty: qtyNumber,
      uom: uom === product.unit ? null : uom,
      allocations:
        mode === "manual" && !trackSerial
          ? pickedRows.map((item) => ({
              locationId: item.row.locationId,
              lotId: item.row.lotId,
              qty: item.qty,
            }))
          : null,
      overrideReason: reason.trim() || null,
      serials: trackSerial ? serialList : undefined,
      unitPrice: price.trim() === "" ? null : price.trim(),
      priceUom:
        price.trim() === "" || priceUom === product.unit ? null : priceUom,
    };
    const result = await issueStockAction({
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
      text: `ออก −${result.data.qtyEa.toLocaleString("th-TH")} ${product.unit}${
        result.data.revenue === null
          ? " · ไม่มีราคา"
          : result.data.unitPrice === 0
            ? " · ไม่คิดราคา (ตัวอย่าง/โปรโมชัน)"
            : ` · ขาย ${formatAmount(result.data.revenue)} บาท`
      }`,
      detail: result.data.override
        ? "เลือกล็อตเอง (บันทึกเหตุผลแล้ว)"
        : "ตามลำดับ FEFO",
    });
    setProduct(null);
    setQty("");
    setSuggestion(null);
    setManual(false);
    setPicked({});
    setReason("");
    router.refresh();
  }

  const closed = issue.status !== "open";
  const enoughForFefo =
    suggestion !== null &&
    suggestion.shortfall === 0 &&
    suggestion.rows.length > 0;
  const canFefo =
    !!product &&
    qtyNumber >= 1 &&
    !busy &&
    !closed &&
    !trackSerial &&
    enoughForFefo &&
    !manual;
  const canManual =
    !!product &&
    qtyNumber >= 1 &&
    !busy &&
    manual &&
    pickedTotal === qtyEa &&
    (!differsFromFefo || reasonOk) &&
    (!usesExpired || (canOverrideExpired && reasonOk));
  const canSerial =
    !!product &&
    trackSerial &&
    qtyNumber >= 1 &&
    !busy &&
    serialList.length === qtyEa;

  const visibleStock = locationFilter
    ? stockRows.filter((row) => row.locationId === locationFilter.id)
    : stockRows;

  return (
    <ScanLayout
      context={`ใบเบิก ${issue.issueNo}`}
      chip={issue.customerCode}
      scanInput={
        <ScanInput
          resetKey={resetKey}
          onScan={handleScan}
          disabled={closed}
          label="สแกนหรือค้นหาสินค้า (รหัส QR / บาร์โค้ด / รหัสสินค้า)"
        />
      }
      result={
        band ? (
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
        ) : null
      }
      action={
        product ? (
          trackSerial ? (
            <Button
              type="button"
              className="h-16 w-full text-lg"
              disabled={!canSerial || !online}
              onClick={() => submit("fefo")}
              data-testid="issue-confirm"
            >
              {busy ? "กำลังบันทึก…" : "ยืนยันเบิกตาม Serial"}
            </Button>
          ) : manual ? (
            <Button
              type="button"
              className="h-16 w-full text-lg"
              disabled={!canManual || !online}
              onClick={() => submit("manual")}
              data-testid="issue-confirm-manual"
            >
              {busy ? "กำลังบันทึก…" : "ยืนยันตามที่เลือก"}
            </Button>
          ) : (
            <Button
              type="button"
              className="h-16 w-full text-lg"
              disabled={!canFefo || !online}
              onClick={() => submit("fefo")}
              data-testid="issue-confirm-fefo"
            >
              {busy ? "กำลังบันทึก…" : "ยืนยันตามที่แนะนำ"}
            </Button>
          )
        ) : null
      }
    >
      {closed ? (
        <p className="rounded-md bg-muted p-3 text-base">
          ใบเบิกนี้ปิดแล้ว เบิกเพิ่มไม่ได้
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

      {product ? (
        <div className="flex flex-col gap-4" data-testid="issue-form">
          <div className="rounded-md border border-border bg-card p-3">
            <p
              className="font-mono text-base font-semibold"
              data-testid="product-sku"
            >
              {product.sku}
            </p>
            <p className="text-base">{product.name}</p>
          </div>

          <div className="flex flex-col gap-2">
            <label htmlFor="issue-qty" className="text-base font-semibold">
              จำนวนที่เบิก
            </label>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                className="size-16"
                aria-label="ลดจำนวน"
                onClick={() => setQty(String(Math.max(qtyNumber - 1, 0) || ""))}
              >
                <MinusIcon aria-hidden="true" />
              </Button>
              <Input
                id="issue-qty"
                ref={qtyRef}
                inputMode="numeric"
                inputSize="lg"
                className="flex-1 text-center text-[56px] leading-none font-bold tabular-nums"
                value={qty}
                onChange={(event) => {
                  setQty(event.target.value.replace(/[^0-9]/g, "").slice(0, 7));
                  setSuggestion(null);
                  setManual(false);
                }}
                autoComplete="off"
              />
              <Button
                type="button"
                variant="secondary"
                className="size-16"
                aria-label="เพิ่มจำนวน"
                onClick={() => {
                  setQty(String(qtyNumber + 1));
                  setSuggestion(null);
                  setManual(false);
                }}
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
                    aria-pressed={uom === option.uom}
                    onClick={() => {
                      setUom(option.uom);
                      setSuggestion(null);
                      setManual(false);
                    }}
                    className={cn(
                      "min-h-12 rounded-full border px-4 text-base font-semibold",
                      uom === option.uom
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
                <span className="text-base font-semibold tabular-nums">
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

          <PriceField
            id="issue-price"
            value={price}
            uom={priceUom}
            baseUnit={product.unit}
            options={product.uoms}
            onChange={setPrice}
            onUomChange={setPriceUom}
            hint="ถ้าไม่กรอก ระบบใช้ราคาขายของสินค้า (ถ้ามี) ใส่ 0 สำหรับของแจก/ตัวอย่าง"
          />

          {trackSerial ? (
            <FormField
              label={`Serial ที่เบิก (บรรทัดละ 1 ชิ้น · ตอนนี้ ${serialList.length.toLocaleString("th-TH")} จาก ${qtyEa.toLocaleString("th-TH")})`}
              htmlFor="issue-serials"
            >
              <textarea
                id="issue-serials"
                rows={4}
                className="w-full rounded-md border border-input bg-card p-3 font-mono text-base"
                value={serialsText}
                onChange={(event) => setSerialsText(event.target.value)}
              />
            </FormField>
          ) : null}

          {qtyEa >= 1 && suggestion ? (
            <section
              className="flex flex-col gap-2"
              aria-label="ล็อตที่แนะนำ (FEFO)"
              data-testid="fefo-suggestion"
            >
              <h3 className="text-lg font-semibold">
                ล็อตที่แนะนำ (หมดอายุก่อน เบิกก่อน)
              </h3>
              {suggestion.rows.length === 0 ? (
                <p className="rounded-md bg-danger-soft p-3 text-base font-semibold text-danger-soft-foreground">
                  ไม่มีสต็อกที่เบิกได้ (ไม่รวมของหมดอายุและของชำรุด)
                </p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {suggestion.rows.map((row) => {
                    const days = daysToExpiry(row.expiryDate, today);
                    const soon = expiryState(days) === "soon";
                    return (
                      <li
                        key={`${row.locationId}-${row.lotId}`}
                        data-testid="fefo-row"
                        className={cn(
                          "flex flex-wrap items-center justify-between gap-2 rounded-md border border-border p-3 text-base",
                          soon
                            ? "bg-warning-soft text-warning-soft-foreground"
                            : "bg-card",
                        )}
                      >
                        <span>
                          <span className="font-mono font-semibold">
                            {row.lotNo ?? "ไม่มีล็อต"}
                          </span>
                          {row.expiryDate
                            ? ` · BBD ${formatBbd(row.expiryDate)}`
                            : ""}
                          {" · "}
                          <span className="font-mono">{row.locationCode}</span>
                        </span>
                        <span className="flex items-center gap-2">
                          <ExpiryTag days={days} />
                          <span className="font-bold tabular-nums">
                            {row.qty.toLocaleString("th-TH")} {product.unit}
                          </span>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
              {suggestion.shortfall > 0 ? (
                <p
                  role="alert"
                  className="rounded-md bg-danger-soft p-3 text-base font-semibold text-danger-soft-foreground"
                >
                  สต็อกไม่พอ ขาดอีก{" "}
                  {suggestion.shortfall.toLocaleString("th-TH")} {product.unit}
                </p>
              ) : null}
              {!trackSerial && !manual ? (
                <Button
                  type="button"
                  variant="secondary"
                  className="h-12 self-start"
                  onClick={() => openManual(product)}
                  data-testid="choose-lots"
                >
                  เลือกล็อตเอง
                </Button>
              ) : null}
            </section>
          ) : null}

          {manual && !trackSerial ? (
            <section
              className="flex flex-col gap-3"
              aria-label="เลือกล็อตเอง"
              data-testid="manual-pick"
            >
              <h3 className="text-lg font-semibold">เลือกล็อตและตำแหน่งเอง</h3>
              <p className="text-sm text-muted-foreground">
                สแกนตำแหน่ง (L-…) เพื่อดูเฉพาะที่นั่น · เลือกแล้ว{" "}
                {pickedTotal.toLocaleString("th-TH")} จาก{" "}
                {qtyEa.toLocaleString("th-TH")} {product.unit}
                {locationFilter ? ` · ตำแหน่ง ${locationFilter.code}` : ""}
              </p>
              {locationFilter ? (
                <Button
                  type="button"
                  variant="ghost"
                  className="self-start"
                  onClick={() => setLocationFilter(null)}
                >
                  แสดงทุกตำแหน่ง
                </Button>
              ) : null}
              <ul className="flex flex-col gap-2">
                {visibleStock.map((row) => {
                  const key = `${row.locationId}|${row.lotId ?? ""}`;
                  const days = daysToExpiry(row.expiryDate, today);
                  const expired = expiryState(days) === "expired";
                  const disabled = expired && !canOverrideExpired;
                  return (
                    <li
                      key={key}
                      className={cn(
                        "flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-card p-3 text-base",
                        expired && "bg-danger-soft",
                      )}
                    >
                      <span className={cn(expired && "line-through")}>
                        <span className="font-mono font-semibold">
                          {row.lotNo ?? "ไม่มีล็อต"}
                        </span>
                        {row.expiryDate
                          ? ` · BBD ${formatBbd(row.expiryDate)}`
                          : ""}
                        {" · "}
                        <span className="font-mono">{row.locationCode}</span>
                        {" · มี "}
                        {row.onHand.toLocaleString("th-TH")}
                      </span>
                      <span className="flex items-center gap-2">
                        <ExpiryTag days={days} />
                        <Input
                          aria-label={`จำนวนจาก ${row.lotNo ?? "ไม่มีล็อต"} ที่ ${row.locationCode}`}
                          inputMode="numeric"
                          className="w-24 text-right tabular-nums"
                          disabled={disabled}
                          value={picked[key] ?? ""}
                          onChange={(event) =>
                            setPicked((current) => ({
                              ...current,
                              [key]: event.target.value
                                .replace(/[^0-9]/g, "")
                                .slice(0, 7),
                            }))
                          }
                          autoComplete="off"
                        />
                      </span>
                    </li>
                  );
                })}
              </ul>
              {pickedTotal > 0 && (differsFromFefo || usesExpired) ? (
                <FormField
                  label={
                    usesExpired
                      ? "เหตุผลที่เบิกล็อตหมดอายุ"
                      : "เหตุผลที่ไม่เบิกตามลำดับ FEFO"
                  }
                  htmlFor="issue-reason"
                  required
                  hint="อย่างน้อย 5 ตัวอักษร จะถูกบันทึกในประวัติสต็อก"
                >
                  <Input
                    id="issue-reason"
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                    autoComplete="off"
                  />
                </FormField>
              ) : null}
              {pickedTotal !== qtyEa ? (
                <p className="text-sm text-muted-foreground">
                  จำนวนที่เลือกต้องรวมได้ {qtyEa.toLocaleString("th-TH")}{" "}
                  {product.unit}
                </p>
              ) : null}
            </section>
          ) : null}

          {trackSerial ? (
            <FormField
              label="เหตุผล (ถ้าไม่ได้เบิกตามลำดับ FEFO)"
              htmlFor="issue-serial-reason"
            >
              <Input
                id="issue-serial-reason"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                autoComplete="off"
              />
            </FormField>
          ) : null}
        </div>
      ) : (
        <p className="text-base text-muted-foreground">
          สแกนสินค้าที่จะเบิกออก
        </p>
      )}
    </ScanLayout>
  );
}
