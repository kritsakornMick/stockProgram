"use client";

import {
  ArrowRightIcon,
  CheckCircle2Icon,
  CircleIcon,
  MinusIcon,
  PlusIcon,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { FormField } from "@/components/form-controls";
import { ResultBand, ScanLayout } from "@/components/scan-layout";
import { ScanInput, useScanCompletion } from "@/components/scan-input";
import { Button } from "@/components/ui/button";
import { useOnline } from "@/lib/realtime/online";
import { Input } from "@/components/ui/input";
import {
  lookupLocationAction,
  lookupProductAction,
  stockAtAction,
  transferStockAction,
} from "@/features/stock/actions";
import { useRequestKey } from "@/features/stock/hooks";
import type {
  LocationMatch,
  ProductMatch,
  StockRow,
} from "@/features/stock/types";
import { formatBbd } from "@/lib/dates";
import type { ActionError } from "@/lib/errors";
import { feedback } from "@/lib/feedback";
import { parseScan } from "@/lib/qr";
import { cn } from "@/lib/utils";

type Band = {
  tone: "success" | "danger" | "warning";
  text: string;
  detail?: string;
};

function describeError(error: ActionError): Band {
  return { tone: "danger", text: error.message, detail: error.detail };
}

function Step({
  done,
  active,
  label,
  children,
}: {
  done: boolean;
  active: boolean;
  label: string;
  children?: React.ReactNode;
}) {
  return (
    <li
      className={cn(
        "flex items-start gap-3 rounded-md border p-3",
        active ? "border-foreground bg-card" : "border-border bg-card/60",
      )}
    >
      {done ? (
        <CheckCircle2Icon
          className="mt-0.5 size-6 shrink-0 text-success"
          aria-hidden="true"
        />
      ) : (
        <CircleIcon
          className="mt-0.5 size-6 shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-base font-semibold">{label}</span>
        {children}
      </div>
    </li>
  );
}

// Move stock between locations (docs/phase-2 B4): scan the source location, scan the product and
// pick the lot, enter the quantity, scan the destination, confirm.
export function MoveFlow({ initialProduct }: { initialProduct?: string }) {
  const [source, setSource] = useState<LocationMatch | null>(null);
  const online = useOnline();
  const [product, setProduct] = useState<ProductMatch | null>(null);
  const [choices, setChoices] = useState<ProductMatch[] | null>(null);
  const [lots, setLots] = useState<StockRow[]>([]);
  const [lot, setLot] = useState<StockRow | null>(null);
  const [qty, setQty] = useState("");
  const [serialsText, setSerialsText] = useState("");
  const [destination, setDestination] = useState<LocationMatch | null>(null);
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
        fadeTimer.current = window.setTimeout(() => setBand(null), 5000);
      }
    },
    [scanCompleted],
  );

  const reset = useCallback(() => {
    setSource(null);
    setProduct(null);
    setChoices(null);
    setLots([]);
    setLot(null);
    setQty("");
    setSerialsText("");
    setDestination(null);
  }, []);

  const chooseProduct = useCallback(
    async (match: ProductMatch, at: LocationMatch) => {
      setChoices(null);
      if (!match.isActive) {
        feedback("error");
        show({ tone: "danger", text: `สินค้า ${match.sku} ถูกปิดใช้งานอยู่` });
        return;
      }
      const result = await stockAtAction({
        productId: match.id,
        locationId: at.id,
      });
      if (!result.ok) {
        feedback("error");
        show(describeError(result.error));
        return;
      }
      if (result.data.length === 0) {
        feedback("error");
        show({
          tone: "danger",
          text: `ไม่มีสต็อกสินค้านี้ที่ตำแหน่ง ${at.code}`,
          detail: `${match.sku} · ${match.name}`,
        });
        return;
      }
      setProduct(match);
      setLots(result.data);
      setLot(result.data.length === 1 ? (result.data[0] ?? null) : null);
      setQty("");
      setSerialsText("");
      feedback("success");
      show(null);
      window.setTimeout(() => qtyRef.current?.focus(), 50);
    },
    [show],
  );

  // Coming from the scan lookup page: the product is chosen once the source is scanned.
  const preselected = useRef(false);
  useEffect(() => {
    if (!initialProduct || !source || product || preselected.current) return;
    preselected.current = true;
    void lookupProductAction({ code: initialProduct, customerId: null }).then(
      (result) => {
        const match =
          result.ok && result.data.length === 1 ? result.data[0] : null;
        if (match) void chooseProduct(match, source);
      },
    );
  }, [initialProduct, source, product, chooseProduct]);

  const handleScan = useCallback(
    async (code: string) => {
      const parsed = parseScan(code);

      if (parsed.kind === "location") {
        const result = await lookupLocationAction({ code, warehouseId: null });
        if (!result.ok) {
          feedback("error");
          show(describeError(result.error));
          return;
        }
        const found = result.data;
        if (!found) {
          feedback("error");
          show({ tone: "danger", text: "ไม่พบตำแหน่งนี้ในระบบ" });
          return;
        }
        if (!found.isActive) {
          feedback("error");
          show({
            tone: "danger",
            text: `ตำแหน่ง ${found.code} ถูกปิดใช้งานอยู่`,
          });
          return;
        }
        if (!source) {
          setSource(found);
          feedback("success");
          show(null);
          return;
        }
        if (!product || !lot) {
          feedback("error");
          show({
            tone: "danger",
            text: "สแกนสินค้าและเลือกล็อตก่อน จึงจะสแกนปลายทางได้",
          });
          return;
        }
        if (found.id === source.id) {
          feedback("error");
          show({
            tone: "danger",
            text: "ตำแหน่งปลายทางต้องไม่ใช่ที่เดียวกับต้นทาง",
          });
          return;
        }
        if (found.kind === "damaged") {
          feedback("error");
          show({
            tone: "danger",
            text: "ย้ายเข้าตำแหน่งชำรุดไม่ได้ ใช้หน้าปรับยอดแทน",
          });
          return;
        }
        setDestination(found);
        feedback("success");
        show(null);
        return;
      }

      if (parsed.kind === "order" || parsed.kind === "serial") {
        feedback("error");
        show({
          tone: "danger",
          text: "รหัสนี้ใช้ในหน้านี้ไม่ได้ กรุณาสแกนตำแหน่งหรือสินค้า",
        });
        return;
      }
      if (!source) {
        feedback("error");
        show({ tone: "danger", text: "สแกนตำแหน่งต้นทาง (L-…) ก่อน" });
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
        setChoices(result.data);
        feedback("warning");
        show({ tone: "warning", text: "พบสินค้าหลายรายการ กรุณาเลือก" });
        return;
      }
      await chooseProduct(result.data[0] as ProductMatch, source);
    },
    [source, product, lot, show, chooseProduct],
  );

  const qtyNumber = /^[0-9]{1,7}$/.test(qty) ? Number(qty) : 0;
  const serialList = serialsText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");
  const trackSerial = product?.trackSerial ?? false;
  const enough = lot !== null && qtyNumber >= 1 && qtyNumber <= lot.onHand;
  const canMove =
    !busy &&
    product !== null &&
    lot !== null &&
    source !== null &&
    destination !== null &&
    enough &&
    (!trackSerial || serialList.length === qtyNumber);

  async function submit() {
    if (!canMove || !product || !lot || !source || !destination) return;
    setBusy(true);
    const request = {
      productId: product.id,
      lotId: lot.lotId,
      fromLocationId: source.id,
      toLocationId: destination.id,
      qty: qtyNumber,
      serials: trackSerial ? serialList : undefined,
    };
    const result = await transferStockAction({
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
      text: `ย้าย ${qtyNumber.toLocaleString("th-TH")} ${product.unit} · ${source.code} → ${destination.code}`,
      detail: `คงเหลือต้นทาง ${result.data.fromBalance.toLocaleString("th-TH")} · ปลายทาง ${result.data.toBalance.toLocaleString("th-TH")}`,
    });
    reset();
  }

  return (
    <ScanLayout
      context="ย้ายสินค้าระหว่างตำแหน่ง"
      chip={source?.code}
      scanInput={
        <ScanInput
          resetKey={resetKey}
          onScan={handleScan}
          label={
            source
              ? product
                ? "สแกนตำแหน่งปลายทาง (L-…)"
                : "สแกนสินค้า"
              : "สแกนตำแหน่งต้นทาง (L-…)"
          }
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
        <Button
          type="button"
          className="h-16 w-full text-lg"
          disabled={!canMove || !online}
          onClick={submit}
          data-testid="move-confirm"
        >
          <ArrowRightIcon aria-hidden="true" />
          {busy ? "กำลังย้าย…" : "ยืนยันย้ายสินค้า"}
        </Button>
      }
    >
      <ol className="flex flex-col gap-2">
        <Step
          done={source !== null}
          active={source === null}
          label="1. ตำแหน่งต้นทาง"
        >
          <span className="font-mono text-base" data-testid="move-source">
            {source?.code ?? "สแกน QR ของตำแหน่ง"}
          </span>
        </Step>

        <Step
          done={product !== null && lot !== null}
          active={source !== null && (product === null || lot === null)}
          label="2. สินค้าและล็อต"
        >
          {choices ? (
            <ul className="flex flex-col gap-2">
              {choices.map((choice) => (
                <li key={choice.id}>
                  <Button
                    type="button"
                    variant="secondary"
                    className="h-12 w-full justify-start"
                    onClick={() => source && chooseProduct(choice, source)}
                  >
                    <span className="font-mono">{choice.sku}</span>
                    <span className="truncate">{choice.name}</span>
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
          {product ? (
            <>
              <span className="text-base" data-testid="move-product">
                <span className="font-mono font-semibold">{product.sku}</span>{" "}
                {product.name}
              </span>
              <ul className="flex flex-col gap-2" aria-label="เลือกล็อต">
                {lots.map((row) => {
                  const selected = lot?.lotId === row.lotId;
                  return (
                    <li key={row.lotId ?? "none"}>
                      <button
                        type="button"
                        aria-pressed={selected}
                        onClick={() => setLot(row)}
                        className={cn(
                          "flex min-h-12 w-full items-center justify-between gap-2 rounded-md border px-3 text-left text-base",
                          selected
                            ? "border-foreground bg-primary-soft font-semibold"
                            : "border-border bg-card",
                        )}
                      >
                        <span>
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
            </>
          ) : (
            <span className="text-base text-muted-foreground">
              สแกนสินค้าที่จะย้าย
            </span>
          )}
        </Step>

        <Step
          done={enough && (!trackSerial || serialList.length === qtyNumber)}
          active={product !== null && lot !== null && !enough}
          label="3. จำนวน"
        >
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              className="size-14"
              aria-label="ลดจำนวน"
              disabled={!lot}
              onClick={() => setQty(String(Math.max(qtyNumber - 1, 0) || ""))}
            >
              <MinusIcon aria-hidden="true" />
            </Button>
            <Input
              ref={qtyRef}
              aria-label="จำนวนที่ย้าย"
              inputMode="numeric"
              inputSize="lg"
              disabled={!lot}
              className="w-40 text-center text-3xl font-bold tabular-nums"
              value={qty}
              onChange={(event) =>
                setQty(event.target.value.replace(/[^0-9]/g, "").slice(0, 7))
              }
              autoComplete="off"
            />
            <Button
              type="button"
              variant="secondary"
              className="size-14"
              aria-label="เพิ่มจำนวน"
              disabled={!lot}
              onClick={() => setQty(String(qtyNumber + 1))}
            >
              <PlusIcon aria-hidden="true" />
            </Button>
          </div>
          {lot && qtyNumber > lot.onHand ? (
            <p role="alert" className="text-base font-semibold text-danger">
              เกินสต็อกที่มี ({lot.onHand.toLocaleString("th-TH")})
            </p>
          ) : null}
          {trackSerial ? (
            <FormField
              label={`Serial ที่ย้าย (บรรทัดละ 1 ชิ้น · ${serialList.length.toLocaleString("th-TH")} จาก ${qtyNumber.toLocaleString("th-TH")})`}
              htmlFor="move-serials"
            >
              <textarea
                id="move-serials"
                rows={3}
                className="w-full rounded-md border border-input bg-card p-3 font-mono text-base"
                value={serialsText}
                onChange={(event) => setSerialsText(event.target.value)}
              />
            </FormField>
          ) : null}
        </Step>

        <Step
          done={destination !== null}
          active={enough && destination === null}
          label="4. ตำแหน่งปลายทาง"
        >
          <span className="font-mono text-base" data-testid="move-destination">
            {destination?.code ?? "สแกน QR ของตำแหน่งปลายทาง"}
          </span>
        </Step>
      </ol>
    </ScanLayout>
  );
}
