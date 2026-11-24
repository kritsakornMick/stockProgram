"use client";

import { MinusIcon, PlusIcon, Undo2Icon } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { CostField } from "@/components/cost-field";
import { ProductThumb } from "@/components/product-thumb";
import { FormField, NativeSelect } from "@/components/form-controls";
import {
  useScanCompletion,
  type ScanInputHandle,
} from "@/components/scan-input";
import { ResultBand, ScanLayout } from "@/components/scan-layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  lookupLocationAction,
  lookupProductAction,
} from "@/features/stock/actions";
import {
  listQuickEntriesAction,
  quickReceiveAction,
  searchProductsAction,
  startQuickSessionAction,
  undoQuickReceiveAction,
  type QuickEntry,
} from "@/features/stock/barcode-actions";
import { QuickSearch } from "@/features/stock/components/quick-search";
import { SerialCapture } from "@/features/stock/components/serial-capture";
import {
  UnknownBarcodePanel,
  type CustomerChoice,
} from "@/features/stock/components/unknown-barcode-panel";
import { useProductImages } from "@/features/products/use-product-images";
import { useRequestKey } from "@/features/stock/hooks";
import type { ProductMatch } from "@/features/stock/types";
import { formatDateTime } from "@/lib/dates";
import type { ActionError } from "@/lib/errors";
import { feedback } from "@/lib/feedback";
import { formatAmount } from "@/lib/money";
import { parseScan } from "@/lib/qr";
import { useFeatures } from "@/components/features-provider";
import { useOnline } from "@/lib/realtime/online";
import { describeEntry } from "@/lib/uom";
import { cn } from "@/lib/utils";

type Band = {
  tone: "success" | "danger" | "warning";
  text: string;
  detail?: string;
};

type Warehouse = { id: string; code: string; name: string };

type Entry = {
  qty: string;
  uom: string;
  lotNo: string;
  expiryDate: string;
  cost: string;
  costUom: string;
  serials: string[];
  generate: boolean;
};

const EMPTY: Entry = {
  qty: "",
  uom: "",
  lotNo: "",
  expiryDate: "",
  cost: "",
  costUom: "",
  serials: [],
  generate: false,
};

// Quick receive (docs/phase-3b D8): scan a barcode or type a name, key the quantity, press Enter.
// No receipt is made first: the product tells the customer and the line goes to the daily quick
// receipt of (customer, warehouse, day). A shop without lot tracking sees only: product, quantity,
// save. Cost is under "เพิ่มเติม".
export function QuickReceive({
  warehouses,
  customers,
  initialCode,
}: {
  warehouses: Warehouse[];
  customers: CustomerChoice[];
  // A code to start with (from the scan lookup page): handled like a scan.
  initialCode?: string;
}) {
  const online = useOnline();
  const features = useFeatures();
  const [warehouseId, setWarehouseId] = useState(warehouses[0]?.id ?? "");
  const [location, setLocation] = useState<{ id: string; code: string } | null>(
    null,
  );
  const [product, setProduct] = useState<ProductMatch | null>(null);
  const images = useProductImages(product ? [product.id] : []);
  const [choices, setChoices] = useState<ProductMatch[] | null>(null);
  const [unknownCode, setUnknownCode] = useState<string | null>(null);
  const [entry, setEntry] = useState<Entry>(EMPTY);
  const [band, setBand] = useState<Band | null>(null);
  const [busy, setBusy] = useState(false);
  const [printSerials, setPrintSerials] = useState<string[]>([]);
  const [entries, setEntries] = useState<QuickEntry[]>([]);
  const { resetKey, scanCompleted } = useScanCompletion();
  const { keyFor, done } = useRequestKey();
  const qtyRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<ScanInputHandle>(null);
  const undoKeys = useRef(new Map<number, string>());
  // Set when the user picks a warehouse. The remembered warehouse arrives from the server a
  // moment after the page opens and must not overwrite a choice made in the meantime.
  const warehouseChosen = useRef(false);

  // On opening: earlier days' quick receipts are closed, and the last warehouse comes back.
  useEffect(() => {
    let cancelled = false;
    void startQuickSessionAction().then((result) => {
      if (cancelled || !result.ok) return;
      setEntries(result.data.entries);
      const last = result.data.lastWarehouseId;
      if (
        last &&
        !warehouseChosen.current &&
        warehouses.some((w) => w.id === last)
      ) {
        setWarehouseId(last);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [warehouses]);

  const show = useCallback(
    (next: Band | null) => {
      setBand(next);
      if (next && next.tone !== "warning") scanCompleted();
    },
    [scanCompleted],
  );
  const showError = (error: ActionError) => {
    feedback("error");
    show({ tone: "danger", text: error.message, detail: error.detail });
  };

  const choose = useCallback(
    (match: ProductMatch) => {
      setChoices(null);
      setUnknownCode(null);
      if (!match.isActive) {
        feedback("error");
        show({ tone: "danger", text: `สินค้า ${match.sku} ถูกปิดใช้งานอยู่` });
        return;
      }
      setPrintSerials([]);
      setProduct(match);
      setEntry({
        ...EMPTY,
        uom: match.matchedUom ?? match.unit,
        cost: match.standardCost === null ? "" : String(match.standardCost),
        costUom: match.unit,
      });
      feedback("success");
      show(null);
      // The quantity field exists one render later, and a closing picker dialog may still hold
      // the focus for a moment: try again a few times, but never take the focus from a field the
      // user has already moved to.
      for (const delay of [50, 200, 450, 800]) {
        window.setTimeout(() => {
          const active = document.activeElement;
          if (active === qtyRef.current) return;
          if (
            delay === 50 ||
            active === null ||
            active === document.body ||
            active.id === "scan-input"
          ) {
            qtyRef.current?.focus();
          }
        }, delay);
      }
    },
    [show],
  );

  const handleScan = useCallback(
    async (code: string) => {
      const parsed = parseScan(code);
      if (parsed.kind === "location") {
        const found = await lookupLocationAction({ code, warehouseId });
        if (!found.ok) return showError(found.error);
        if (!found.data) {
          feedback("error");
          return show({
            tone: "danger",
            text: "ไม่พบตำแหน่งนี้ในคลังที่เลือก",
          });
        }
        if (
          !found.data.isActive ||
          !["storage", "receiving"].includes(found.data.kind)
        ) {
          feedback("error");
          return show({
            tone: "danger",
            text: `รับเข้าที่ตำแหน่ง ${found.data.code} ไม่ได้`,
          });
        }
        setLocation({ id: found.data.id, code: found.data.code });
        feedback("success");
        return show({ tone: "success", text: `ตำแหน่ง: ${found.data.code}` });
      }
      if (parsed.kind === "order" || parsed.kind === "serial") {
        feedback("error");
        return show({
          tone: "danger",
          text: "รหัสนี้ใช้ที่นี่ไม่ได้ กรุณาสแกนสินค้า",
        });
      }

      const exact = await lookupProductAction({ code, customerId: null });
      if (!exact.ok) return showError(exact.error);
      if (exact.data.length === 1) return choose(exact.data[0] as ProductMatch);
      if (exact.data.length > 1) {
        setProduct(null);
        setChoices(exact.data);
        feedback("warning");
        return show({ tone: "warning", text: "พบสินค้าหลายรายการ กรุณาเลือก" });
      }

      // Not an exact code: search by name or material code.
      const found = await searchProductsAction({ q: code, customerId: null });
      if (!found.ok) return showError(found.error);
      if (found.data.length === 1) return choose(found.data[0] as ProductMatch);
      if (found.data.length > 1) {
        setProduct(null);
        setChoices(found.data);
        feedback("warning");
        return show({ tone: "warning", text: "พบสินค้าหลายรายการ กรุณาเลือก" });
      }
      feedback("error");
      if (/^\S{4,64}$/.test(code)) {
        setProduct(null);
        setUnknownCode(code);
        return show({
          tone: "warning",
          text: "ไม่รู้จักบาร์โค้ดนี้",
          detail: "ผูกกับสินค้าที่มีอยู่ หรือสร้างสินค้าใหม่ได้ด้านล่าง",
        });
      }
      return show({ tone: "danger", text: "ไม่พบสินค้า", detail: code });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- showError only calls stable setters
    [choose, show, warehouseId],
  );

  const pack = product?.uoms.find((u) => u.uom === entry.uom) ?? null;
  const perUnit = pack?.qtyPerUnit ?? 1;
  const qtyNumber = /^[0-9]{1,7}$/.test(entry.qty) ? Number(entry.qty) : 0;
  const trackSerial = (product?.trackSerial ?? false) && features.serials;
  const qtyEa = qtyNumber * perUnit;
  const canSave =
    product !== null &&
    warehouseId !== "" &&
    qtyNumber >= 1 &&
    !busy &&
    online &&
    (!(product.trackLots && features.lots) || entry.lotNo.trim() !== "") &&
    (!(product.trackExpiry && features.lots) || entry.expiryDate !== "") &&
    (!trackSerial || entry.generate || entry.serials.length === qtyEa);

  async function save() {
    if (!product || !canSave) return;
    setBusy(true);
    const cost = entry.cost.trim();
    const request = {
      productId: product.id,
      warehouseId,
      locationId: location?.id ?? null,
      qty: qtyNumber,
      uom: entry.uom === product.unit ? null : entry.uom,
      lotNo: product.trackLots && features.lots ? entry.lotNo.trim() : null,
      expiryDate:
        product.trackExpiry && features.lots ? entry.expiryDate : null,
      unitCost: cost === "" ? null : cost,
      costUom:
        cost === "" || entry.costUom === product.unit ? null : entry.costUom,
      serials: trackSerial && !entry.generate ? entry.serials : undefined,
      generateSerials: trackSerial && entry.generate,
    };
    const result = await quickReceiveAction({
      ...request,
      idempotencyKey: keyFor(JSON.stringify(request)),
    });
    setBusy(false);
    if (!result.ok) return showError(result.error);
    done();
    feedback("success");
    toast.success(
      `รับเข้า ${product.sku} +${result.data.qtyEa.toLocaleString("th-TH")} ${product.unit}`,
    );
    show({
      tone: "success",
      text: `+${result.data.qtyEa.toLocaleString("th-TH")} ${product.unit}${
        result.data.valueChange === null
          ? ""
          : ` · ${formatAmount(result.data.valueChange)} บาท`
      } · ${product.sku}`,
      detail: `ใบรับ ${result.data.receiptNo} · คงเหลือ ${result.data.balanceAfter.toLocaleString("th-TH")}`,
    });
    setPrintSerials(
      entry.generate && result.data.serials.length > 0
        ? result.data.serials
        : [],
    );
    setProduct(null);
    setEntry(EMPTY);
    searchRef.current?.clear();
    searchRef.current?.focus();
    const list = await listQuickEntriesAction();
    if (list.ok) setEntries(list.data);
  }

  async function undo(item: QuickEntry) {
    let key = undoKeys.current.get(item.movementId);
    if (!key) {
      key = crypto.randomUUID();
      undoKeys.current.set(item.movementId, key);
    }
    const result = await undoQuickReceiveAction({
      movementId: item.movementId,
      idempotencyKey: key,
    });
    if (!result.ok) return showError(result.error);
    feedback("success");
    show({ tone: "success", text: `ยกเลิกการรับ ${item.sku} แล้ว` });
    const list = await listQuickEntriesAction();
    if (list.ok) setEntries(list.data);
  }

  const warehouse = warehouses.find((w) => w.id === warehouseId);

  const started = useRef(false);
  useEffect(() => {
    if (!initialCode || started.current) return;
    started.current = true;
    void handleScan(initialCode);
  }, [initialCode, handleScan]);

  return (
    <ScanLayout
      context="รับสินค้าด่วน"
      chip={location?.code ?? "RECEIVING"}
      scanInput={
        <QuickSearch
          ref={searchRef}
          customers={customers}
          resetKey={resetKey}
          onScan={handleScan}
          onPick={choose}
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
          <Button
            type="button"
            size="lg"
            className="h-16 w-full text-lg"
            disabled={!canSave}
            onClick={save}
            data-testid="quick-save"
          >
            {busy ? "กำลังรับเข้า…" : "รับเข้า"}
          </Button>
        ) : null
      }
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        {warehouses.length > 1 ? (
          <label className="flex items-center gap-2 text-base font-semibold">
            คลัง
            <NativeSelect
              value={warehouseId}
              onChange={(event) => {
                warehouseChosen.current = true;
                setWarehouseId(event.target.value);
                setLocation(null);
              }}
              className="min-w-40"
              data-testid="quick-warehouse"
            >
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.code}
                </option>
              ))}
            </NativeSelect>
          </label>
        ) : (
          <span className="text-base font-semibold">
            คลัง {warehouse?.code ?? "-"}
          </span>
        )}
        {features.invoiceReceiving ? (
          <Link
            href="/receiving"
            className="inline-flex min-h-12 items-center rounded-full border border-border bg-secondary px-4 text-base font-semibold text-secondary-foreground shadow-[0_2px_8px_rgb(26_26_26/0.12)] hover:bg-primary-soft"
          >
            รับตาม Invoice
          </Link>
        ) : null}
      </div>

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

      {choices ? (
        <ul className="flex flex-col gap-2" aria-label="เลือกสินค้า">
          {choices.map((item) => (
            <li key={item.id}>
              <Button
                type="button"
                variant="secondary"
                className="h-14 w-full justify-start"
                onClick={() => choose(item)}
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

      {unknownCode ? (
        <UnknownBarcodePanel
          key={unknownCode}
          code={unknownCode}
          customerId={null}
          customers={customers}
          onResolved={choose}
          onCancel={() => setUnknownCode(null)}
        />
      ) : null}

      {product ? (
        <div className="flex flex-col gap-4" data-testid="quick-form">
          <div className="flex items-center gap-3 rounded-md border border-border bg-card p-3">
            <ProductThumb
              url={images[product.id]}
              alt={product.name}
              className="size-16"
            />
            <div className="min-w-0">
              <p
                className="font-mono text-base font-semibold"
                data-testid="product-sku"
              >
                {product.sku}
              </p>
              <p className="text-base">{product.name}</p>
              <p className="text-sm text-muted-foreground">
                {product.customerCode}
              </p>
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <label htmlFor="quick-qty" className="text-base font-semibold">
              จำนวน
            </label>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                className="size-16"
                aria-label="ลดจำนวน"
                onClick={() =>
                  setEntry((v) => ({
                    ...v,
                    qty: String(Math.max(qtyNumber - 1, 0) || ""),
                  }))
                }
              >
                <MinusIcon aria-hidden="true" />
              </Button>
              <Input
                id="quick-qty"
                ref={qtyRef}
                inputMode="numeric"
                inputSize="lg"
                className="flex-1 text-center text-[56px] leading-none font-bold tabular-nums"
                value={entry.qty}
                onChange={(event) =>
                  setEntry((v) => ({
                    ...v,
                    qty: event.target.value.replace(/[^0-9]/g, "").slice(0, 7),
                  }))
                }
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void save();
                  }
                }}
                autoComplete="off"
              />
              <Button
                type="button"
                variant="secondary"
                className="size-16"
                aria-label="เพิ่มจำนวน"
                onClick={() =>
                  setEntry((v) => ({ ...v, qty: String(qtyNumber + 1) }))
                }
              >
                <PlusIcon aria-hidden="true" />
              </Button>
            </div>
            {features.packSizes && product.uoms.length > 0 ? (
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
                        setEntry((v) => ({ ...v, uom: option.uom }))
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
                    {describeEntry(qtyNumber, pack.uom, perUnit, product.unit)}
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>

          {product.trackLots && features.lots ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label="เลขล็อต" htmlFor="quick-lot" required>
                <Input
                  id="quick-lot"
                  inputSize="lg"
                  value={entry.lotNo}
                  onChange={(event) =>
                    setEntry((v) => ({ ...v, lotNo: event.target.value }))
                  }
                  autoComplete="off"
                />
              </FormField>
              {product.trackExpiry && features.lots ? (
                <FormField
                  label="BBD / วันหมดอายุ"
                  htmlFor="quick-expiry"
                  required
                >
                  <Input
                    id="quick-expiry"
                    inputSize="lg"
                    type="date"
                    value={entry.expiryDate}
                    onChange={(event) =>
                      setEntry((v) => ({
                        ...v,
                        expiryDate: event.target.value,
                      }))
                    }
                  />
                </FormField>
              ) : null}
            </div>
          ) : null}

          {trackSerial ? (
            <SerialCapture
              idPrefix="quick"
              expected={qtyEa}
              serials={entry.serials}
              onSerialsChange={(serials) =>
                setEntry((v) => ({ ...v, serials }))
              }
              generate={entry.generate}
              onGenerateChange={(generate) =>
                setEntry((v) => ({ ...v, generate }))
              }
            />
          ) : null}

          <details className="rounded-md border border-border p-3">
            <summary className="min-h-11 cursor-pointer text-base font-semibold">
              เพิ่มเติม (ต้นทุน)
            </summary>
            <div className="mt-3">
              <CostField
                id="quick-cost"
                value={entry.cost}
                uom={entry.costUom}
                baseUnit={product.unit}
                options={features.packSizes ? product.uoms : []}
                onChange={(cost) => setEntry((v) => ({ ...v, cost }))}
                onUomChange={(costUom) => setEntry((v) => ({ ...v, costUom }))}
                hint="ถ้าไม่กรอก ระบบใช้ต้นทุนมาตรฐานของสินค้า (ถ้ามี)"
              />
            </div>
          </details>
        </div>
      ) : (
        <p className="text-base text-muted-foreground">
          สแกนสินค้า หรือพิมพ์ชื่อสินค้าเพื่อเริ่มรับเข้าที่{" "}
          {location?.code ?? "RECEIVING"} (สแกน QR ตำแหน่ง L-… เพื่อเปลี่ยนชั้น)
        </p>
      )}

      <section className="flex flex-col gap-2" aria-label="รายการรับวันนี้">
        <h2 className="text-lg font-semibold">รับวันนี้ (ของฉัน)</h2>
        {entries.length === 0 ? (
          <p className="text-base text-muted-foreground">ยังไม่มีรายการ</p>
        ) : (
          <ul className="flex flex-col gap-2" data-testid="quick-entries">
            {entries.map((item) => (
              <li
                key={item.movementId}
                className={cn(
                  "flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-card p-3 text-base",
                  item.undone && "text-muted-foreground line-through",
                )}
                data-testid="quick-entry"
              >
                <span className="min-w-0">
                  <span className="font-mono font-semibold">{item.sku}</span>{" "}
                  <span className="truncate">{item.name}</span>
                  <span className="block text-sm text-muted-foreground">
                    {formatDateTime(item.createdAt)} · {item.receiptNo}
                  </span>
                </span>
                <span className="flex items-center gap-3">
                  <span className="font-semibold tabular-nums">
                    +{item.qtyEa.toLocaleString("th-TH")} {item.unit}
                  </span>
                  {item.canUndo ? (
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => void undo(item)}
                      disabled={!online}
                    >
                      <Undo2Icon aria-hidden="true" />
                      ยกเลิก
                    </Button>
                  ) : item.undone ? (
                    <span className="text-sm">ยกเลิกแล้ว</span>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </ScanLayout>
  );
}
