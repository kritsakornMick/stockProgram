"use client";

import { LinkIcon, PackagePlusIcon, SearchIcon, XIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { FormField, NativeSelect } from "@/components/form-controls";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  TrackingBoxes,
  useTrackingBoxes,
} from "@/features/products/components/tracking-boxes";
import {
  linkBarcodeAction,
  loadTrackingDefaultsAction,
  quickCreateProductAction,
  searchProductsAction,
  type TrackingDefaultsInfo,
} from "@/features/stock/barcode-actions";
import { lookupProductAction } from "@/features/stock/actions";
import { useRequestKey } from "@/features/stock/hooks";
import type { ProductMatch } from "@/features/stock/types";
import type { ActionError } from "@/lib/errors";
import { feedback } from "@/lib/feedback";
import { isValidCostText } from "@/lib/money";
import { cn } from "@/lib/utils";

export type CustomerChoice = { id: string; code: string; name: string };

type Tab = "link" | "create";

// An unknown barcode at receiving (docs/phase-3b D5): an inline panel, not a modal. Either link
// the code to a product that already exists, or create the product with the code prefilled.
// Either way the screen continues with that product selected. When the customer is not known (a
// scan outside a receipt) the panel asks for it first.
export function UnknownBarcodePanel({
  code,
  customerId,
  customers = [],
  onResolved,
  onCancel,
}: {
  code: string;
  // The customer of the receipt; null outside a receipt (then `customers` is asked).
  customerId: string | null;
  customers?: CustomerChoice[];
  onResolved: (match: ProductMatch) => void;
  onCancel: () => void;
}) {
  const [tab, setTab] = useState<Tab>("link");
  const [chosenCustomer, setChosenCustomer] = useState(customerId ?? "");
  const customer = customerId ?? chosenCustomer;
  const [error, setError] = useState<ActionError | null>(null);
  const [busy, setBusy] = useState(false);

  // after a successful link or create: load the product (with its pack sizes) and continue
  async function resolve(productId: string) {
    const found = await lookupProductAction({ code, customerId: customer });
    const match = found.ok
      ? found.data.find((item) => item.id === productId)
      : undefined;
    if (!match) {
      setError({
        code: "UNKNOWN",
        message: "ไม่พบสินค้าหลังบันทึก กรุณาลองสแกนใหม่",
      });
      return;
    }
    feedback("success");
    onResolved(match);
  }

  return (
    <section
      className="flex flex-col gap-3 rounded-md border border-border bg-card p-3"
      aria-label="ไม่รู้จักบาร์โค้ด"
      data-testid="unknown-barcode"
    >
      <div className="flex items-start justify-between gap-2">
        <h2 className="text-lg font-semibold">
          ไม่รู้จักบาร์โค้ดนี้:{" "}
          <span className="font-mono" data-testid="unknown-code">
            {code}
          </span>
        </h2>
        <Button type="button" variant="ghost" onClick={onCancel}>
          <XIcon aria-hidden="true" />
          ปิด
        </Button>
      </div>

      {customerId === null ? (
        <FormField label="เจ้าของสินค้า" htmlFor="unknown-customer" required>
          <NativeSelect
            id="unknown-customer"
            value={chosenCustomer}
            onChange={(event) => setChosenCustomer(event.target.value)}
          >
            <option value="">เลือกเจ้าของสินค้า</option>
            {customers.map((item) => (
              <option key={item.id} value={item.id}>
                {item.code} · {item.name}
              </option>
            ))}
          </NativeSelect>
        </FormField>
      ) : null}

      <div
        role="tablist"
        aria-label="วิธีจัดการบาร์โค้ด"
        className="flex gap-2"
      >
        {(
          [
            ["link", "ผูกกับสินค้าที่มีอยู่", LinkIcon],
            ["create", "สร้างสินค้าใหม่", PackagePlusIcon],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => {
              setTab(id);
              setError(null);
            }}
            className={cn(
              "inline-flex min-h-12 items-center gap-2 rounded-full border px-4 text-base font-semibold",
              tab === id
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-card",
            )}
          >
            <Icon className="size-5" aria-hidden="true" />
            {label}
          </button>
        ))}
      </div>

      {error ? (
        <p
          role="alert"
          className="rounded-md bg-danger-soft p-3 text-base font-medium text-danger-soft-foreground"
        >
          {error.message}
          {error.detail ? ` (${error.detail})` : ""}
        </p>
      ) : null}

      {customer === "" ? (
        <p className="text-base text-muted-foreground">
          เลือกเจ้าของสินค้าก่อน
        </p>
      ) : tab === "link" ? (
        <LinkTab
          code={code}
          customerId={customer}
          busy={busy}
          setBusy={setBusy}
          setError={setError}
          onLinked={resolve}
        />
      ) : (
        <CreateTab
          code={code}
          customerId={customer}
          busy={busy}
          setBusy={setBusy}
          setError={setError}
          onCreated={resolve}
        />
      )}
    </section>
  );
}

type TabProps = {
  code: string;
  customerId: string;
  busy: boolean;
  setBusy: (value: boolean) => void;
  setError: (error: ActionError | null) => void;
};

function LinkTab({
  code,
  customerId,
  busy,
  setBusy,
  setError,
  onLinked,
}: TabProps & { onLinked: (productId: string) => Promise<void> }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ProductMatch[]>([]);
  const [selected, setSelected] = useState<ProductMatch | null>(null);
  const [uom, setUom] = useState("");
  const { keyFor, done } = useRequestKey();

  useEffect(() => {
    const text = query.trim();
    if (text.length < 1) return;
    let stale = false;
    const timer = window.setTimeout(async () => {
      const result = await searchProductsAction({ q: text, customerId });
      if (!stale) setResults(result.ok ? result.data : []);
    }, 250);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [query, customerId]);

  async function link() {
    if (!selected) return;
    setBusy(true);
    setError(null);
    const request = {
      productId: selected.id,
      barcode: code,
      uom: uom === selected.unit ? null : uom,
    };
    const result = await linkBarcodeAction({
      ...request,
      idempotencyKey: keyFor(JSON.stringify(request)),
    });
    if (!result.ok) {
      setBusy(false);
      feedback("error");
      setError(result.error);
      return;
    }
    done();
    await onLinked(selected.id);
    setBusy(false);
  }

  return (
    <div className="flex flex-col gap-3">
      <FormField label="ค้นหาสินค้า (ชื่อหรือรหัส)" htmlFor="link-search">
        <div className="relative">
          <SearchIcon
            className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            id="link-search"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              if (event.target.value.trim() === "") setResults([]);
            }}
            className="pl-10"
            autoComplete="off"
          />
        </div>
      </FormField>
      {results.length > 0 && !selected ? (
        <ul className="flex flex-col gap-2" aria-label="สินค้าที่พบ">
          {results.map((item) => (
            <li key={item.id}>
              <Button
                type="button"
                variant="secondary"
                className="h-14 w-full justify-start"
                onClick={() => {
                  setSelected(item);
                  setUom(item.unit);
                }}
              >
                <span className="font-mono">{item.sku}</span>
                <span className="truncate">{item.name}</span>
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {selected ? (
        <div className="flex flex-col gap-3 rounded-md border border-border p-3">
          <p className="text-base">
            <span className="font-mono font-semibold">{selected.sku}</span>{" "}
            {selected.name}
          </p>
          <div
            role="group"
            aria-label="บาร์โค้ดนี้เป็นของหน่วย"
            className="flex flex-wrap items-center gap-2"
          >
            <span className="text-base font-semibold">บาร์โค้ดนี้เป็นของ</span>
            {[
              { uom: selected.unit, label: `ชิ้น (${selected.unit})` },
              ...selected.uoms.map((u) => ({
                uom: u.uom,
                label: `${u.uom} (${u.qtyPerUnit.toLocaleString("th-TH")} ${selected.unit})`,
              })),
            ].map((option) => (
              <button
                key={option.uom}
                type="button"
                aria-pressed={uom === option.uom}
                onClick={() => setUom(option.uom)}
                className={cn(
                  "min-h-12 rounded-full border px-4 text-base font-semibold",
                  uom === option.uom
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-card",
                )}
              >
                {option.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="lg"
              disabled={busy}
              onClick={link}
              data-testid="link-save"
            >
              <LinkIcon aria-hidden="true" />
              {busy ? "กำลังบันทึก…" : "ผูกบาร์โค้ดและรับต่อ"}
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setSelected(null)}
            >
              เลือกสินค้าอื่น
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function CreateTab({
  code,
  customerId,
  busy,
  setBusy,
  setError,
  onCreated,
}: TabProps & { onCreated: (productId: string) => Promise<void> }) {
  const [sku, setSku] = useState("");
  const [name, setName] = useState("");
  const [unit, setUnit] = useState("EA");
  const [caseUom, setCaseUom] = useState("");
  const [caseQty, setCaseQty] = useState("");
  const [barcodeFor, setBarcodeFor] = useState<"unit" | "case">("unit");
  const [cost, setCost] = useState("");
  const [price, setPrice] = useState("");
  const { keyFor, done } = useRequestKey();

  // The customer's tracking defaults, so the boxes show what the new product will get. Until
  // they arrive (or if they cannot be read) the boxes are hidden and nothing is sent.
  const [loaded, setLoaded] = useState<{
    customerId: string;
    info: TrackingDefaultsInfo;
  } | null>(null);
  useEffect(() => {
    let stale = false;
    void loadTrackingDefaultsAction({ customerId }).then((result) => {
      if (!stale && result.ok) setLoaded({ customerId, info: result.data });
    });
    return () => {
      stale = true;
    };
  }, [customerId]);
  const defaults = loaded?.customerId === customerId ? loaded.info : null;
  const tracking = useTrackingBoxes(
    defaults?.customer ?? null,
    defaults ? customerId : "",
    defaults?.serialDefault ?? false,
  );

  const hasCase = caseUom.trim() !== "" && /^[0-9]{1,6}$/.test(caseQty);
  const costInvalid = cost.trim() !== "" && !isValidCostText(cost);
  const priceInvalid =
    price.trim() !== "" && !/^[0-9]{1,12}(\.[0-9]{1,2})?$/.test(price.trim());
  const ready =
    sku.trim() !== "" &&
    name.trim() !== "" &&
    !costInvalid &&
    !priceInvalid &&
    (caseUom.trim() === "") === (caseQty.trim() === "");

  async function create() {
    setBusy(true);
    setError(null);
    const forCase = hasCase && barcodeFor === "case";
    const request = {
      customerId,
      sku: sku.trim(),
      name: name.trim(),
      unit: unit.trim() || "EA",
      barcode: forCase ? null : code,
      caseUom: hasCase ? caseUom.trim().toUpperCase() : null,
      caseQty: hasCase ? Number(caseQty) : null,
      caseBarcode: forCase ? code : null,
      standardCost: cost.trim() === "" ? null : cost.trim(),
      sellingPrice: price.trim() === "" ? null : price.trim(),
      // only the boxes the user changed; the others follow the customer's defaults
      ...(tracking.state.touched.lots
        ? { trackLots: tracking.state.flags.lots }
        : {}),
      ...(tracking.state.touched.expiry
        ? { trackExpiry: tracking.state.flags.expiry }
        : {}),
      ...(tracking.state.touched.serial
        ? { trackSerial: tracking.state.flags.serial }
        : {}),
    };
    const result = await quickCreateProductAction({
      ...request,
      idempotencyKey: keyFor(JSON.stringify(request)),
    });
    if (!result.ok) {
      setBusy(false);
      feedback("error");
      setError(result.error);
      return;
    }
    done();
    await onCreated(result.data.id);
    setBusy(false);
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-3 md:grid-cols-2">
        <FormField label="รหัสสินค้า (Material Code)" htmlFor="qc-sku" required>
          <Input
            id="qc-sku"
            value={sku}
            onChange={(event) => setSku(event.target.value)}
            className="font-mono"
            autoComplete="off"
          />
        </FormField>
        <FormField label="ชื่อสินค้า" htmlFor="qc-name" required>
          <Input
            id="qc-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            autoComplete="off"
          />
        </FormField>
        <FormField label="หน่วยนับ" htmlFor="qc-unit">
          <Input
            id="qc-unit"
            value={unit}
            onChange={(event) => setUnit(event.target.value)}
            className="font-mono"
            autoComplete="off"
          />
        </FormField>
        <FormField label="บาร์โค้ด" htmlFor="qc-barcode" hint="ได้จากที่สแกน">
          <Input id="qc-barcode" value={code} readOnly className="font-mono" />
        </FormField>
      </div>
      <details className="rounded-md border border-border p-3">
        <summary className="min-h-11 cursor-pointer text-base font-semibold">
          เพิ่มเติม (ขนาดลัง ต้นทุน ราคาขาย การติดตาม)
        </summary>
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          <FormField label="รหัสหน่วยบรรจุ เช่น CS" htmlFor="qc-case-uom">
            <Input
              id="qc-case-uom"
              value={caseUom}
              onChange={(event) =>
                setCaseUom(event.target.value.toUpperCase().slice(0, 10))
              }
              className="font-mono"
              autoComplete="off"
            />
          </FormField>
          <FormField label="จำนวนชิ้นต่อหน่วยบรรจุ" htmlFor="qc-case-qty">
            <Input
              id="qc-case-qty"
              inputMode="numeric"
              value={caseQty}
              onChange={(event) =>
                setCaseQty(
                  event.target.value.replace(/[^0-9]/g, "").slice(0, 6),
                )
              }
              autoComplete="off"
            />
          </FormField>
          {hasCase ? (
            <div
              role="group"
              aria-label="บาร์โค้ดนี้เป็นของ"
              className="flex flex-wrap items-center gap-2 md:col-span-2"
            >
              <span className="text-base font-semibold">
                บาร์โค้ดนี้เป็นของ
              </span>
              {(
                [
                  ["unit", `ชิ้น (${unit.trim() || "EA"})`],
                  ["case", caseUom.trim().toUpperCase()],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={barcodeFor === id}
                  onClick={() => setBarcodeFor(id)}
                  className={cn(
                    "min-h-12 rounded-full border px-4 text-base font-semibold",
                    barcodeFor === id
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-card",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          ) : null}
          {defaults ? (
            <div className="md:col-span-2">
              <TrackingBoxes
                state={tracking.state}
                onChange={tracking.set}
                idPrefix="qc-track"
                customerChosen
              />
            </div>
          ) : null}
          <FormField
            label="ต้นทุนมาตรฐาน (บาท/ชิ้น)"
            htmlFor="qc-cost"
            error={costInvalid ? "ตัวเลข ทศนิยมไม่เกิน 4 ตำแหน่ง" : undefined}
          >
            <Input
              id="qc-cost"
              inputMode="decimal"
              value={cost}
              onChange={(event) =>
                setCost(event.target.value.replace(/[^0-9.]/g, "").slice(0, 16))
              }
              className="text-right tabular-nums"
              autoComplete="off"
            />
          </FormField>
          <FormField
            label="ราคาขาย (บาท/ชิ้น)"
            htmlFor="qc-price"
            error={priceInvalid ? "ตัวเลข ทศนิยมไม่เกิน 2 ตำแหน่ง" : undefined}
          >
            <Input
              id="qc-price"
              inputMode="decimal"
              value={price}
              onChange={(event) =>
                setPrice(
                  event.target.value.replace(/[^0-9.]/g, "").slice(0, 16),
                )
              }
              className="text-right tabular-nums"
              autoComplete="off"
            />
          </FormField>
        </div>
      </details>
      <div>
        <Button
          type="button"
          size="lg"
          disabled={!ready || busy}
          onClick={create}
          data-testid="create-save"
        >
          <PackagePlusIcon aria-hidden="true" />
          {busy ? "กำลังบันทึก…" : "สร้างสินค้าและรับต่อ"}
        </Button>
      </div>
    </div>
  );
}
