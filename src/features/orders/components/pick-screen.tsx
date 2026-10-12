"use client";

import { CheckCircle2Icon, MinusIcon, PlusIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { FormField } from "@/components/form-controls";
import { ScanInput, useScanCompletion } from "@/components/scan-input";
import { ResultBand, ScanLayout } from "@/components/scan-layout";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { lookupSerialAction, pickItemAction } from "@/features/orders/actions";
import type { OrderItemRow, PickSuggestion } from "@/features/orders/types";
import {
  lookupLocationAction,
  lookupProductAction,
  stockAtAction,
} from "@/features/stock/actions";
import { useRequestKey } from "@/features/stock/hooks";
import type { StockRow } from "@/features/stock/types";
import { formatBbd } from "@/lib/dates";
import type { ActionError } from "@/lib/errors";
import { feedback } from "@/lib/feedback";
import { useOnline } from "@/lib/realtime/online";
import { parseScan } from "@/lib/qr";
import { daysBetween } from "@/lib/report-dates";
import { expiryState } from "@/lib/uom";
import { cn } from "@/lib/utils";

type Band = {
  tone: "success" | "danger" | "warning";
  text: string;
  detail?: string;
};

type Place = { id: string; code: string };

const WRONG_PRODUCT = "สินค้าไม่ตรงกับออเดอร์";

function describeError(error: ActionError): Band {
  return { tone: "danger", text: error.message, detail: error.detail };
}

// The pick screen (Phase 4). The picker scans a location, then the product; the screen suggests
// where to take it from in FEFO order (nearest best-before date first). A scan of a product that is
// not on the order is refused with a buzz. A lot that is not the first by best-before date shows a
// yellow warning and asks for a reason before the pick can be confirmed. Everything that changes
// stock goes through pick_item on the server, which checks all of this again.
export function PickScreen({
  order,
  items,
  suggestions,
  today,
  canOverrideExpired,
}: {
  order: {
    id: string;
    orderNo: string;
    customerId: string;
    customerCode: string;
    warehouseId: string;
    status: "pending" | "picking" | "packed" | "shipped" | "cancelled";
    qrCode: string;
  };
  items: OrderItemRow[];
  suggestions: PickSuggestion[];
  today: string;
  canOverrideExpired: boolean;
}) {
  const router = useRouter();
  const online = useOnline();
  const [location, setLocation] = useState<Place | null>(null);
  const [itemId, setItemId] = useState<string | null>(null);
  const [rows, setRows] = useState<StockRow[]>([]);
  const [lotKey, setLotKey] = useState<string>("");
  const [qty, setQty] = useState("");
  const [reason, setReason] = useState("");
  const [serials, setSerials] = useState<string[]>([]);
  const [serialPlace, setSerialPlace] = useState<{
    location: Place;
    lotId: string | null;
  } | null>(null);
  const [band, setBand] = useState<Band | null>(null);
  const [busy, setBusy] = useState(false);
  const { resetKey, scanCompleted } = useScanCompletion();
  const { keyFor, done } = useRequestKey();
  const fadeTimer = useRef<number | undefined>(undefined);
  const qtyRef = useRef<HTMLInputElement>(null);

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

  const item = items.find((candidate) => candidate.id === itemId) ?? null;
  const remaining = item ? item.qty - item.pickedQty : 0;
  const totalQty = items.reduce((sum, line) => sum + line.qty, 0);
  const totalPicked = items.reduce((sum, line) => sum + line.pickedQty, 0);
  const complete = totalQty > 0 && totalPicked === totalQty;
  const closed = order.status !== "pending" && order.status !== "picking";

  const suggestionsOf = useCallback(
    (id: string) => suggestions.filter((s) => s.orderItemId === id),
    [suggestions],
  );
  const firstLotId = item ? (suggestionsOf(item.id)[0]?.lotId ?? null) : null;

  // The lots of the chosen product at the chosen location, nearest best-before date first.
  const lotRows = useMemo(
    () =>
      [...rows].sort((a, b) => {
        if (a.expiryDate === b.expiryDate) {
          return (a.lotNo ?? "").localeCompare(b.lotNo ?? "");
        }
        if (a.expiryDate === null) return 1;
        if (b.expiryDate === null) return -1;
        return a.expiryDate.localeCompare(b.expiryDate);
      }),
    [rows],
  );
  const isExpired = (row: StockRow) =>
    expiryState(row.expiryDate ? daysBetween(today, row.expiryDate) : null) ===
    "expired";
  const chosen = lotRows.find((row) => `${row.lotId ?? ""}` === lotKey) ?? null;
  const trackLots = item?.trackLots ?? false;
  const trackSerial = item?.trackSerial ?? false;
  const differsFromFefo =
    trackLots && chosen !== null && (chosen.lotId ?? null) !== firstLotId;
  const needsReason = differsFromFefo || (chosen !== null && isExpired(chosen));
  const reasonOk = reason.trim().length >= 5;

  const qtyNumber = trackSerial
    ? serials.length
    : /^[0-9]{1,7}$/.test(qty)
      ? Number(qty)
      : 0;
  const maxQty = trackSerial
    ? remaining
    : Math.min(remaining, chosen?.onHand ?? 0);

  const loadRows = useCallback(
    async (productId: string, place: Place, wantedLot?: string | null) => {
      const result = await stockAtAction({
        productId,
        locationId: place.id,
        warehouseId: order.warehouseId,
      });
      if (!result.ok) {
        feedback("error");
        show(describeError(result.error));
        return;
      }
      const usable = result.data.filter((row) => row.onHand > 0);
      setRows(usable);
      const sorted = [...usable].sort((a, b) => {
        if (a.expiryDate === b.expiryDate) return 0;
        if (a.expiryDate === null) return 1;
        if (b.expiryDate === null) return -1;
        return a.expiryDate.localeCompare(b.expiryDate);
      });
      const firstUsable = sorted.find(
        (row) =>
          !(
            expiryState(
              row.expiryDate ? daysBetween(today, row.expiryDate) : null,
            ) === "expired"
          ) || canOverrideExpired,
      );
      const preferred =
        wantedLot !== undefined
          ? sorted.find((row) => (row.lotId ?? null) === wantedLot)
          : firstUsable;
      setLotKey(preferred ? `${preferred.lotId ?? ""}` : "");
      return usable;
    },
    [order.warehouseId, show, today, canOverrideExpired],
  );

  function resetSelection(keepLocation: boolean) {
    setItemId(null);
    setRows([]);
    setLotKey("");
    setQty("");
    setReason("");
    setSerials([]);
    setSerialPlace(null);
    if (!keepLocation) setLocation(null);
  }

  async function chooseItem(line: OrderItemRow, place: Place | null) {
    setItemId(line.id);
    setReason("");
    setSerials([]);
    setSerialPlace(null);
    setQty("");
    if (place && !line.trackSerial) {
      const loaded = await loadRows(line.productId, place);
      if (loaded && loaded.length === 0) {
        feedback("error");
        show({
          tone: "danger",
          text: `ไม่มี ${line.sku} ที่ตำแหน่ง ${place.code}`,
          detail: "เลือกตำแหน่งอื่นตามที่แนะนำ",
        });
        return;
      }
      if (loaded) {
        const first = loaded[0];
        setQty(String(Math.min(line.qty - line.pickedQty, first?.onHand ?? 1)));
      }
    } else {
      setRows([]);
      setLotKey("");
    }
    feedback("success");
    show({
      tone: "success",
      text: `${line.sku} · ${line.productName}`,
      detail: place
        ? undefined
        : line.trackSerial
          ? "สแกน Serial ของสินค้า"
          : "สแกนตำแหน่งที่หยิบ",
    });
    window.setTimeout(() => qtyRef.current?.focus(), 50);
  }

  const handleScan = useCallback(
    async (code: string) => {
      if (closed) return;
      const parsed = parseScan(code);

      if (parsed.kind === "location") {
        const result = await lookupLocationAction({
          code,
          warehouseId: order.warehouseId,
        });
        if (!result.ok || !result.data) {
          feedback("error");
          show({ tone: "danger", text: "ไม่พบตำแหน่งนี้ในคลังของออเดอร์" });
          return;
        }
        if (!["storage", "receiving"].includes(result.data.kind)) {
          feedback("error");
          show({
            tone: "danger",
            text: `หยิบจากตำแหน่ง ${result.data.code} ไม่ได้`,
          });
          return;
        }
        const place = { id: result.data.id, code: result.data.code };
        setLocation(place);
        if (item && !item.trackSerial) {
          const loaded = await loadRows(item.productId, place);
          if (loaded && loaded.length === 0) {
            feedback("error");
            show({
              tone: "danger",
              text: `ไม่มี ${item.sku} ที่ตำแหน่ง ${place.code}`,
            });
            return;
          }
          if (loaded && loaded[0]) {
            setQty(String(Math.min(remaining, loaded[0].onHand)));
          }
        }
        feedback("success");
        show({ tone: "success", text: `ตำแหน่ง ${place.code}` });
        return;
      }

      if (parsed.kind === "order") {
        feedback("error");
        show({
          tone: "danger",
          text: "รหัสนี้ใช้ในหน้านี้ไม่ได้ กรุณาสแกนสินค้า",
        });
        return;
      }

      // A serial number (S-... or the manufacturer's) of a serial product on this order.
      const serialHasLines = items.some(
        (line) => line.trackSerial && line.pickedQty < line.qty,
      );
      if (serialHasLines && parsed.kind !== "product") {
        const found = await lookupSerialAction({ orderId: order.id, code });
        if (found.ok && found.data) {
          const line = items.find(
            (candidate) => candidate.productId === found.data?.productId,
          );
          if (!line || line.pickedQty >= line.qty) {
            feedback("error");
            show({ tone: "danger", text: WRONG_PRODUCT });
            return;
          }
          const place = {
            id: found.data.locationId,
            code: found.data.locationCode,
          };
          if (
            itemId === line.id &&
            serialPlace &&
            (serialPlace.location.id !== place.id ||
              serialPlace.lotId !== found.data.lotId)
          ) {
            feedback("error");
            show({
              tone: "danger",
              text: "Serial นี้อยู่คนละตำแหน่งหรือล็อต หยิบแยกเป็นอีกรอบ",
            });
            return;
          }
          if (itemId === line.id && serials.includes(found.data.serialNo)) {
            feedback("warning");
            show({ tone: "warning", text: "สแกน Serial นี้ไปแล้ว" });
            return;
          }
          if (itemId !== line.id) setSerials([]);
          if (
            itemId === line.id &&
            serials.length >= line.qty - line.pickedQty
          ) {
            feedback("error");
            show({ tone: "danger", text: "Serial ครบตามจำนวนที่ต้องหยิบแล้ว" });
            return;
          }
          setItemId(line.id);
          setLocation(place);
          setSerialPlace({ location: place, lotId: found.data.lotId });
          setSerials((current) =>
            itemId === line.id
              ? [...current, found.data!.serialNo]
              : [found.data!.serialNo],
          );
          feedback("success");
          show({
            tone: "success",
            text: `Serial ${found.data.serialNo}`,
            detail: `${line.sku} · ตำแหน่ง ${place.code}`,
          });
          return;
        }
      }

      const result = await lookupProductAction({
        code,
        customerId: order.customerId,
      });
      if (!result.ok) {
        feedback("error");
        show(describeError(result.error));
        return;
      }
      const matchIds = new Set(result.data.map((match) => match.id));
      const line = items.find((candidate) => matchIds.has(candidate.productId));
      if (!line) {
        feedback("error");
        show({
          tone: "danger",
          text: WRONG_PRODUCT,
          detail: `รหัสที่สแกน ${code}`,
        });
        return;
      }
      if (line.pickedQty >= line.qty) {
        feedback("warning");
        show({
          tone: "warning",
          text: `${line.sku} หยิบครบตามออเดอร์แล้ว`,
        });
        return;
      }
      await chooseItem(line, location);
    },
    // chooseItem and loadRows close over the current selection on purpose.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- handlers are rebuilt with the selection
    [
      closed,
      items,
      itemId,
      location,
      serials,
      serialPlace,
      item,
      remaining,
      order,
    ],
  );

  async function submit() {
    if (!item) return;
    const place = trackSerial ? serialPlace?.location : location;
    if (!place) return;
    const lotId = trackSerial
      ? (serialPlace?.lotId ?? null)
      : (chosen?.lotId ?? null);
    setBusy(true);
    const request = {
      orderItemId: item.id,
      locationId: place.id,
      lotId,
      qty: qtyNumber,
      overrideReason: needsReason ? reason.trim() : null,
      serials: trackSerial ? serials : undefined,
    };
    const result = await pickItemAction({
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
      text: `หยิบ ${item.sku} +${qtyNumber.toLocaleString("th-TH")}`,
      detail:
        result.data.remaining === 0
          ? "ครบตามออเดอร์ของรายการนี้แล้ว"
          : `เหลืออีก ${result.data.remaining.toLocaleString("th-TH")}`,
    });
    resetSelection(true);
    router.refresh();
  }

  const canPick =
    !!item &&
    !closed &&
    !busy &&
    online &&
    qtyNumber >= 1 &&
    qtyNumber <= remaining &&
    (trackSerial
      ? !!serialPlace && serials.length === qtyNumber
      : !!location && !!chosen && qtyNumber <= (chosen?.onHand ?? 0)) &&
    (!needsReason || reasonOk) &&
    (!chosen || !isExpired(chosen) || canOverrideExpired);

  return (
    <ScanLayout
      context={`ออเดอร์ ${order.orderNo}`}
      chip={location?.code ?? order.customerCode}
      scanInput={
        <ScanInput
          resetKey={resetKey}
          onScan={handleScan}
          disabled={closed}
          label="สแกนตำแหน่ง แล้วสแกนสินค้า (หรือ Serial)"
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
        complete ? (
          <Link
            href={`/pack?code=${encodeURIComponent(order.qrCode)}`}
            data-testid="go-pack"
            className="inline-flex h-16 w-full items-center justify-center gap-2 rounded-full bg-primary text-lg font-semibold text-primary-foreground hover:bg-primary-hover"
          >
            <CheckCircle2Icon aria-hidden="true" />
            หยิบครบแล้ว ไปแพ็ก
          </Link>
        ) : item ? (
          <Button
            type="button"
            className="h-16 w-full text-lg"
            disabled={!canPick}
            onClick={() => void submit()}
            data-testid="pick-confirm"
          >
            {busy
              ? "กำลังบันทึก…"
              : needsReason
                ? `ยืนยันหยิบนอกลำดับ ${qtyNumber.toLocaleString("th-TH")} ชิ้น`
                : `หยิบ ${qtyNumber.toLocaleString("th-TH")} ชิ้น`}
          </Button>
        ) : null
      }
    >
      <div className="flex flex-col gap-1" data-testid="pick-progress">
        <div className="flex items-center justify-between text-base font-semibold">
          <span>
            หยิบแล้ว {totalPicked.toLocaleString("th-TH")} /{" "}
            {totalQty.toLocaleString("th-TH")}
          </span>
          <StatusBadge status={`order.${order.status}`} />
        </div>
        <div
          role="progressbar"
          aria-label="ความคืบหน้าการหยิบ"
          aria-valuemin={0}
          aria-valuemax={totalQty}
          aria-valuenow={totalPicked}
          className="h-3 w-full overflow-hidden rounded-sm border border-border bg-muted"
        >
          <div
            className="h-full bg-success"
            style={{
              width: `${totalQty === 0 ? 0 : Math.round((totalPicked * 100) / totalQty)}%`,
            }}
          />
        </div>
      </div>

      {closed ? (
        <p className="rounded-md bg-muted p-3 text-base">
          ออเดอร์นี้อยู่ในสถานะที่หยิบเพิ่มไม่ได้
        </p>
      ) : null}

      <ul className="flex flex-col gap-2" aria-label="รายการที่ต้องหยิบ">
        {items.map((line) => {
          const left = line.qty - line.pickedQty;
          const here = suggestionsOf(line.id).slice(0, 3);
          const active = line.id === itemId;
          return (
            <li
              key={line.id}
              data-testid="pick-line"
              data-sku={line.sku}
              className={cn(
                "flex flex-col gap-2 rounded-md border bg-card p-3",
                active ? "border-primary" : "border-border",
              )}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-mono text-base font-semibold">
                    {line.sku}
                  </p>
                  <p className="truncate text-base">{line.productName}</p>
                </div>
                <p
                  className="text-xl font-bold whitespace-nowrap tabular-nums"
                  data-testid={`line-progress-${line.sku}`}
                >
                  {left === 0 ? (
                    <span className="inline-flex items-center gap-1 text-success">
                      <CheckCircle2Icon className="size-5" aria-hidden="true" />
                      ครบ
                    </span>
                  ) : (
                    `${line.pickedQty.toLocaleString("th-TH")} / ${line.qty.toLocaleString("th-TH")}`
                  )}
                </p>
              </div>
              {left > 0 && here.length > 0 ? (
                <ul
                  className="flex flex-col gap-1"
                  aria-label="ที่แนะนำให้หยิบ"
                >
                  {here.map((s) => (
                    <li
                      key={`${s.locationId}-${s.lotId}`}
                      data-testid="pick-suggestion"
                      className="flex flex-wrap items-center justify-between gap-2 text-[14px]"
                    >
                      <span>
                        <span className="font-mono font-semibold">
                          {s.locationCode}
                        </span>
                        {s.lotNo ? ` · ล็อต ${s.lotNo}` : ""}
                        {s.expiryDate
                          ? ` · BBD ${formatBbd(s.expiryDate)}`
                          : ""}
                        {` · มี ${s.onHand.toLocaleString("th-TH")}`}
                        {s.rank === 1 ? " · ควรหยิบก่อน" : ""}
                      </span>
                      {!line.trackSerial ? (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            const place = {
                              id: s.locationId,
                              code: s.locationCode,
                            };
                            setLocation(place);
                            void chooseItem(line, place);
                          }}
                        >
                          เลือกที่นี่
                        </Button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ul>

      {item ? (
        <div className="flex flex-col gap-4" data-testid="pick-form">
          <div className="rounded-md border border-border bg-card p-3">
            <p
              className="font-mono text-base font-semibold"
              data-testid="product-sku"
            >
              {item.sku}
            </p>
            <p className="text-base">{item.productName}</p>
            <p className="text-[14px] text-muted-foreground">
              ต้องหยิบอีก {remaining.toLocaleString("th-TH")} {item.unit}
              {location
                ? ` · ตำแหน่ง ${location.code}`
                : " · ยังไม่ได้เลือกตำแหน่ง"}
            </p>
          </div>

          {trackSerial ? (
            <div className="flex flex-col gap-2">
              <p className="text-base font-semibold">
                Serial ที่สแกน ({serials.length.toLocaleString("th-TH")} /{" "}
                {remaining.toLocaleString("th-TH")})
              </p>
              <ul className="flex flex-wrap gap-2">
                {serials.map((serial) => (
                  <li
                    key={serial}
                    className="rounded-sm border border-border bg-card px-2 py-1 font-mono text-[14px]"
                  >
                    {serial}
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <>
              {lotRows.length > 0 ? (
                <fieldset className="flex flex-col gap-2">
                  <legend className="text-base font-semibold">
                    {trackLots ? "เลือกล็อต" : "สต็อกที่ตำแหน่งนี้"}
                  </legend>
                  {lotRows.map((row) => {
                    const expired = isExpired(row);
                    const disabled = expired && !canOverrideExpired;
                    const key = `${row.lotId ?? ""}`;
                    return (
                      <label
                        key={key}
                        className={cn(
                          "flex min-h-12 items-center gap-3 rounded-md border bg-card px-3 py-2 text-base",
                          key === lotKey
                            ? "border-primary bg-primary-soft"
                            : "border-border",
                          expired && "bg-danger-soft",
                        )}
                      >
                        <input
                          type="radio"
                          name="pick-lot"
                          className="size-5 accent-foreground"
                          checked={key === lotKey}
                          disabled={disabled}
                          onChange={() => {
                            setLotKey(key);
                            setQty(String(Math.min(remaining, row.onHand)));
                          }}
                        />
                        <span className="flex-1">
                          <span className="font-mono font-semibold">
                            {row.lotNo ?? "ไม่มีล็อต"}
                          </span>
                          {row.expiryDate
                            ? ` · BBD ${formatBbd(row.expiryDate)}`
                            : ""}
                          {expired ? " · หมดอายุแล้ว" : ""}
                        </span>
                        <span className="font-bold tabular-nums">
                          {row.onHand.toLocaleString("th-TH")}
                        </span>
                      </label>
                    );
                  })}
                </fieldset>
              ) : null}

              <div className="flex flex-col gap-2">
                <label htmlFor="pick-qty" className="text-base font-semibold">
                  จำนวนที่หยิบ
                </label>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    className="size-16"
                    aria-label="ลดจำนวน"
                    onClick={() => setQty(String(Math.max(qtyNumber - 1, 1)))}
                  >
                    <MinusIcon aria-hidden="true" />
                  </Button>
                  <Input
                    id="pick-qty"
                    ref={qtyRef}
                    inputMode="numeric"
                    inputSize="lg"
                    className="flex-1 text-center text-[56px] leading-none font-bold tabular-nums"
                    value={qty}
                    onChange={(event) =>
                      setQty(
                        event.target.value.replace(/[^0-9]/g, "").slice(0, 7),
                      )
                    }
                    autoComplete="off"
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    className="size-16"
                    aria-label="เพิ่มจำนวน"
                    onClick={() =>
                      setQty(
                        String(Math.min(qtyNumber + 1, Math.max(maxQty, 1))),
                      )
                    }
                  >
                    <PlusIcon aria-hidden="true" />
                  </Button>
                </div>
                {qtyNumber > maxQty && maxQty > 0 ? (
                  <p
                    role="alert"
                    className="text-base font-semibold text-danger"
                  >
                    หยิบได้สูงสุด {maxQty.toLocaleString("th-TH")} ชิ้น
                    (ตามที่ต้องการและที่มีในตำแหน่งนี้)
                  </p>
                ) : null}
              </div>
            </>
          )}

          {needsReason ? (
            <div
              className="flex flex-col gap-3 rounded-md border border-warning bg-warning-soft p-3 text-warning-soft-foreground"
              data-testid="fefo-warning"
            >
              <p className="text-base font-semibold">
                {chosen && isExpired(chosen)
                  ? "ล็อตนี้หมดอายุแล้ว หยิบได้เฉพาะผู้ดูแลระบบที่ยืนยันตัวตนสองขั้นตอนและใส่เหตุผล"
                  : "ล็อตนี้ไม่ใช่ล็อตที่หมดอายุก่อน (FEFO)"}
              </p>
              <FormField
                label="เหตุผลที่หยิบนอกลำดับ"
                htmlFor="pick-reason"
                required
                hint="อย่างน้อย 5 ตัวอักษร จะบันทึกในประวัติสต็อก"
              >
                <Input
                  id="pick-reason"
                  data-testid="pick-reason"
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  autoComplete="off"
                />
              </FormField>
            </div>
          ) : null}
        </div>
      ) : (
        <p className="text-base text-muted-foreground">
          {complete
            ? "หยิบครบทุกรายการแล้ว"
            : "สแกนตำแหน่งที่จะหยิบ แล้วสแกนสินค้า"}
        </p>
      )}
    </ScanLayout>
  );
}
