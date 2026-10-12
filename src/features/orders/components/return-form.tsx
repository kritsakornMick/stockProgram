"use client";

import { SearchIcon, Trash2Icon } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  FormField,
  FormGrid,
  FormMessage,
  FormSection,
  NativeSelect,
} from "@/components/form-controls";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { CustomerOption } from "@/features/customers/queries";
import {
  loadReturnableAction,
  receiveReturnAction,
  returnLocationsAction,
  searchProductsAction,
} from "@/features/orders/actions";
import { RETURN_REASONS, type ReturnReason } from "@/features/orders/labels";
import type {
  LocationOption,
  ProductHit,
  ReturnableOrder,
} from "@/features/orders/types";
import { listLotsAction } from "@/features/stock/actions";
import { useRequestKey } from "@/features/stock/hooks";
import type { WarehouseOption } from "@/features/stock/queries";
import type { ActionError } from "@/lib/errors";
import { feedback } from "@/lib/feedback";

type Line = {
  productId: string;
  sku: string;
  name: string;
  unit: string;
  trackSerial: boolean;
  trackLots: boolean;
  // Units that can still come back (shipped minus returned); null without an order.
  maxQty: number | null;
  lots: { id: string; lotNo: string }[];
  lotId: string;
  good: string;
  damaged: string;
  goodSerials: string;
  damagedSerials: string;
};

const serialList = (text: string) =>
  text
    .split(/\r?\n/)
    .map((row) => row.trim())
    .filter((row) => row !== "");

// Receiving returns: scan the order QR (optional) to fill the lines, then enter per line how many
// units are good and how many are damaged. Good units go to RECEIVING (or the chosen location),
// damaged units to the DAMAGED location. A return with an order cannot pass what was shipped.
export function ReturnForm({
  customers,
  warehouses,
  initialOrder,
}: {
  customers: CustomerOption[];
  warehouses: WarehouseOption[];
  initialOrder: ReturnableOrder | null;
}) {
  const [order, setOrder] = useState<ReturnableOrder | null>(initialOrder);
  const [orderCode, setOrderCode] = useState("");
  const [customerId, setCustomerId] = useState(initialOrder?.customerId ?? "");
  const [warehouseId, setWarehouseId] = useState(
    initialOrder?.warehouseId ??
      (warehouses.length === 1 ? (warehouses[0]?.id ?? "") : ""),
  );
  const [reason, setReason] = useState<ReturnReason>("rts_undeliverable");
  const [tracking, setTracking] = useState("");
  const [note, setNote] = useState("");
  const [locationId, setLocationId] = useState("");
  const [locations, setLocations] = useState<LocationOption[]>([]);
  const [lines, setLines] = useState<Line[]>(() => linesOf(initialOrder));
  const [search, setSearch] = useState("");
  const [hits, setHits] = useState<ProductHit[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<ActionError | null>(null);
  const [done, setDone] = useState<{
    returnNo: string;
    units: number;
    id: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const { keyFor, done: keyDone } = useRequestKey();
  const loadedFor = useRef("");

  useEffect(() => {
    if (!warehouseId || loadedFor.current === warehouseId) return;
    loadedFor.current = warehouseId;
    let cancelled = false;
    void returnLocationsAction({ warehouseId }).then((result) => {
      if (cancelled || !result.ok) return;
      setLocations(result.data);
      setLocationId("");
    });
    return () => {
      cancelled = true;
    };
  }, [warehouseId]);

  const openOrder = useCallback(async () => {
    const code = orderCode.trim();
    if (code === "") return;
    setMessage(null);
    const result = await loadReturnableAction({ code });
    if (!result.ok) {
      feedback("error");
      setMessage(result.error.detail ?? result.error.message);
      return;
    }
    if (!result.data) {
      feedback("error");
      setMessage(`ไม่พบออเดอร์ “${code}”`);
      return;
    }
    if (result.data.status !== "shipped") {
      feedback("error");
      setMessage("รับคืนได้เฉพาะออเดอร์ที่ส่งแล้ว");
      return;
    }
    feedback("success");
    setOrder(result.data);
    setCustomerId(result.data.customerId);
    setWarehouseId(result.data.warehouseId);
    setLines(linesOf(result.data));
    setOrderCode("");
  }, [orderCode]);

  async function searchProduct() {
    const term = search.trim();
    if (!customerId) {
      setMessage("กรุณาเลือกร้านก่อน");
      return;
    }
    if (term === "") return;
    setMessage(null);
    const result = await searchProductsAction({ customerId, q: term });
    if (!result.ok) {
      setMessage(result.error.message);
      return;
    }
    if (result.data.length === 0) {
      setMessage(`ไม่พบสินค้า “${term}” ของร้านนี้`);
      return;
    }
    setHits(result.data);
  }

  async function addProduct(hit: ProductHit) {
    setHits(null);
    setSearch("");
    if (lines.some((line) => line.productId === hit.id)) return;
    const lots = await listLotsAction({ productId: hit.id });
    const lotRows = lots.ok
      ? lots.data.map((lot) => ({ id: lot.id, lotNo: lot.lotNo }))
      : [];
    setLines((current) => [
      ...current,
      {
        productId: hit.id,
        sku: hit.sku,
        name: hit.name,
        unit: hit.unit,
        trackSerial: false,
        trackLots: lotRows.length > 0,
        maxQty: null,
        lots: lotRows,
        lotId: "",
        good: "",
        damaged: "",
        goodSerials: "",
        damagedSerials: "",
      },
    ]);
  }

  function update(productId: string, patch: Partial<Line>) {
    setLines((current) =>
      current.map((line) =>
        line.productId === productId ? { ...line, ...patch } : line,
      ),
    );
  }

  const numeric = (text: string) =>
    /^[0-9]{1,7}$/.test(text) ? Number(text) : 0;

  const items = lines.flatMap((line) => {
    const base = {
      productId: line.productId,
      lotId: line.trackLots && line.lotId ? line.lotId : null,
    };
    const out: Record<string, unknown>[] = [];
    if (line.trackSerial) {
      const good = serialList(line.goodSerials);
      const bad = serialList(line.damagedSerials);
      if (good.length > 0) {
        out.push({
          ...base,
          condition: "good",
          serials: good,
          locationId: locationId || null,
        });
      }
      if (bad.length > 0)
        out.push({ ...base, condition: "damaged", serials: bad });
    } else {
      if (numeric(line.good) > 0) {
        out.push({
          ...base,
          condition: "good",
          qty: numeric(line.good),
          locationId: locationId || null,
        });
      }
      if (numeric(line.damaged) > 0) {
        out.push({ ...base, condition: "damaged", qty: numeric(line.damaged) });
      }
    }
    return out;
  });

  const overLimit = lines.some(
    (line) =>
      line.maxQty !== null &&
      (line.trackSerial
        ? serialList(line.goodSerials).length +
          serialList(line.damagedSerials).length
        : numeric(line.good) + numeric(line.damaged)) > line.maxQty,
  );
  const missingLot = lines.some(
    (line) =>
      line.trackLots &&
      !line.lotId &&
      (numeric(line.good) + numeric(line.damaged) > 0 ||
        serialList(line.goodSerials).length +
          serialList(line.damagedSerials).length >
          0),
  );
  const complete =
    customerId !== "" &&
    warehouseId !== "" &&
    items.length > 0 &&
    !overLimit &&
    !missingLot;

  async function submit() {
    setBusy(true);
    setError(null);
    const request = {
      customerId,
      warehouseId,
      orderId: order?.id ?? null,
      reason,
      carrierTrackingNo: tracking.trim() || null,
      note: note.trim() || null,
      items,
    };
    const result = await receiveReturnAction({
      ...request,
      idempotencyKey: keyFor(JSON.stringify(request)),
    });
    setBusy(false);
    if (!result.ok) {
      feedback("error");
      setError(result.error);
      return;
    }
    keyDone();
    feedback("success");
    setDone(result.data);
  }

  if (done) {
    return (
      <div
        role="status"
        data-testid="return-done"
        className="flex max-w-xl flex-col gap-3 rounded-xl border border-border bg-success-soft p-4 text-success-soft-foreground"
      >
        <p className="text-lg font-semibold">
          บันทึกการรับคืน {done.returnNo} แล้ว (
          {done.units.toLocaleString("th-TH")} ชิ้น)
        </p>
        <div className="flex flex-wrap gap-3 text-base font-medium">
          <Link href="/returns" className="underline">
            ดูรายการรับคืน
          </Link>
          {order ? (
            <Link href={`/orders/${order.id}`} className="underline">
              เปิดออเดอร์ {order.orderNo}
            </Link>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <form
      className="flex max-w-4xl flex-col gap-4"
      noValidate
      data-testid="return-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (complete && !busy) void submit();
      }}
    >
      {error ? (
        <div data-testid="return-error">
          <FormMessage>
            {error.message}
            {error.detail ? ` (${error.detail})` : ""}
          </FormMessage>
        </div>
      ) : null}

      <FormSection title="ออเดอร์ที่ตีกลับ">
        <div className="flex flex-col gap-2">
          <label htmlFor="return-order" className="text-base font-semibold">
            สแกน QR ออเดอร์หรือพิมพ์เลขที่ออเดอร์ (ไม่บังคับ)
          </label>
          <div className="flex gap-2">
            <Input
              id="return-order"
              data-testid="return-order"
              value={orderCode}
              onChange={(event) => setOrderCode(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                event.preventDefault();
                void openOrder();
              }}
              autoComplete="off"
              className="h-12 flex-1 font-mono"
            />
            <Button
              type="button"
              variant="secondary"
              className="h-12"
              onClick={() => void openOrder()}
            >
              <SearchIcon aria-hidden="true" />
              เปิดออเดอร์
            </Button>
          </div>
          {order ? (
            <p
              className="text-base font-semibold"
              data-testid="return-order-chip"
            >
              ออเดอร์ <span className="font-mono">{order.orderNo}</span> ·{" "}
              {order.customerCode}{" "}
              <button
                type="button"
                className="ml-2 text-info underline"
                onClick={() => {
                  setOrder(null);
                  setLines([]);
                }}
              >
                ไม่อ้างอิงออเดอร์
              </button>
            </p>
          ) : null}
        </div>
        <FormGrid>
          <FormField
            label="ร้าน (เจ้าของสินค้า)"
            htmlFor="return-customer"
            required
          >
            <NativeSelect
              id="return-customer"
              value={customerId}
              disabled={order !== null}
              onChange={(event) => {
                setCustomerId(event.target.value);
                setLines([]);
              }}
            >
              <option value="">เลือกร้าน</option>
              {customers.map((customer) => (
                <option key={customer.id} value={customer.id}>
                  {customer.code} · {customer.name}
                </option>
              ))}
            </NativeSelect>
          </FormField>
          <FormField label="คลังที่รับคืน" htmlFor="return-warehouse" required>
            <NativeSelect
              id="return-warehouse"
              value={warehouseId}
              disabled={order !== null}
              onChange={(event) => setWarehouseId(event.target.value)}
            >
              <option value="">เลือกคลัง</option>
              {warehouses.map((warehouse) => (
                <option key={warehouse.id} value={warehouse.id}>
                  {warehouse.code} · {warehouse.name}
                </option>
              ))}
            </NativeSelect>
          </FormField>
          <FormField label="เหตุผลที่รับคืน" htmlFor="return-reason" required>
            <NativeSelect
              id="return-reason"
              value={reason}
              onChange={(event) =>
                setReason(event.target.value as ReturnReason)
              }
            >
              {RETURN_REASONS.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </NativeSelect>
          </FormField>
          <FormField label="เลขพัสดุที่ตีกลับ" htmlFor="return-tracking">
            <Input
              id="return-tracking"
              value={tracking}
              onChange={(event) => setTracking(event.target.value)}
              autoComplete="off"
              className="font-mono"
            />
          </FormField>
          <FormField
            label="เก็บของสภาพดีที่ตำแหน่ง"
            htmlFor="return-location"
            hint="ไม่เลือก = RECEIVING แล้วค่อยย้ายเข้าชั้นวางภายหลัง · ของชำรุดเข้า DAMAGED เสมอ"
          >
            <NativeSelect
              id="return-location"
              value={locationId}
              onChange={(event) => setLocationId(event.target.value)}
            >
              <option value="">RECEIVING (ค่าเริ่มต้น)</option>
              {locations
                .filter((location) => location.kind === "storage")
                .map((location) => (
                  <option key={location.id} value={location.id}>
                    {location.code}
                  </option>
                ))}
            </NativeSelect>
          </FormField>
          <FormField label="หมายเหตุ" htmlFor="return-note">
            <Input
              id="return-note"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              autoComplete="off"
            />
          </FormField>
        </FormGrid>
      </FormSection>

      <FormSection title="สินค้าที่รับคืน">
        {order === null ? (
          <div className="flex flex-col gap-2">
            <label htmlFor="return-search" className="text-base font-semibold">
              ค้นหาสินค้า (รหัส ชื่อ หรือบาร์โค้ด) แล้วกด Enter
            </label>
            <div className="flex gap-2">
              <Input
                id="return-search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== "Enter") return;
                  event.preventDefault();
                  void searchProduct();
                }}
                autoComplete="off"
                className="h-12 flex-1 font-mono"
              />
              <Button
                type="button"
                variant="secondary"
                className="h-12"
                onClick={() => void searchProduct()}
              >
                <SearchIcon aria-hidden="true" />
                ค้นหา
              </Button>
            </div>
            {hits ? (
              <ul className="flex flex-col gap-2">
                {hits.map((hit) => (
                  <li key={hit.id}>
                    <Button
                      type="button"
                      variant="secondary"
                      className="h-12 w-full justify-start"
                      onClick={() => void addProduct(hit)}
                    >
                      <span className="font-mono">{hit.sku}</span>
                      <span className="truncate">{hit.name}</span>
                    </Button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
        {message ? (
          <p role="alert" className="text-base font-medium text-danger">
            {message}
          </p>
        ) : null}

        {lines.length === 0 ? (
          <p className="text-base text-muted-foreground">
            {order ? "ออเดอร์นี้ไม่มีรายการ" : "ยังไม่มีสินค้า"}
          </p>
        ) : (
          <ul className="flex flex-col gap-3" data-testid="return-lines">
            {lines.map((line) => (
              <li
                key={line.productId}
                data-testid="return-line"
                className="flex flex-col gap-3 rounded-md border border-border bg-card p-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-mono text-base font-semibold">
                      {line.sku}
                    </p>
                    <p className="truncate text-base">{line.name}</p>
                    {line.maxQty !== null ? (
                      <p className="text-[14px] text-muted-foreground">
                        รับคืนได้อีก {line.maxQty.toLocaleString("th-TH")}{" "}
                        {line.unit}
                      </p>
                    ) : null}
                  </div>
                  {order === null ? (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() =>
                        setLines((current) =>
                          current.filter(
                            (item) => item.productId !== line.productId,
                          ),
                        )
                      }
                    >
                      <Trash2Icon aria-hidden="true" />
                      เอาออก
                    </Button>
                  ) : null}
                </div>
                {line.trackLots ? (
                  <FormField
                    label="ล็อต"
                    htmlFor={`lot-${line.productId}`}
                    required
                  >
                    <NativeSelect
                      id={`lot-${line.productId}`}
                      value={line.lotId}
                      onChange={(event) =>
                        update(line.productId, { lotId: event.target.value })
                      }
                    >
                      <option value="">เลือกล็อต</option>
                      {line.lots.map((lot) => (
                        <option key={lot.id} value={lot.id}>
                          {lot.lotNo}
                        </option>
                      ))}
                    </NativeSelect>
                  </FormField>
                ) : null}
                {line.trackSerial ? (
                  <FormGrid>
                    <FormField
                      label="Serial สภาพดี (บรรทัดละ 1 ชิ้น)"
                      htmlFor={`gs-${line.productId}`}
                    >
                      <textarea
                        id={`gs-${line.productId}`}
                        rows={3}
                        className="w-full rounded-md border border-input bg-card p-3 font-mono text-base"
                        value={line.goodSerials}
                        onChange={(event) =>
                          update(line.productId, {
                            goodSerials: event.target.value,
                          })
                        }
                      />
                    </FormField>
                    <FormField
                      label="Serial ชำรุด (บรรทัดละ 1 ชิ้น)"
                      htmlFor={`ds-${line.productId}`}
                    >
                      <textarea
                        id={`ds-${line.productId}`}
                        rows={3}
                        className="w-full rounded-md border border-input bg-card p-3 font-mono text-base"
                        value={line.damagedSerials}
                        onChange={(event) =>
                          update(line.productId, {
                            damagedSerials: event.target.value,
                          })
                        }
                      />
                    </FormField>
                  </FormGrid>
                ) : (
                  <FormGrid>
                    <FormField
                      label="สภาพดี (ชิ้น)"
                      htmlFor={`good-${line.productId}`}
                    >
                      <Input
                        id={`good-${line.productId}`}
                        aria-label={`สภาพดี ${line.sku}`}
                        inputMode="numeric"
                        className="text-right tabular-nums"
                        value={line.good}
                        onChange={(event) =>
                          update(line.productId, {
                            good: event.target.value
                              .replace(/[^0-9]/g, "")
                              .slice(0, 7),
                          })
                        }
                        autoComplete="off"
                      />
                    </FormField>
                    <FormField
                      label="ชำรุด (ชิ้น)"
                      htmlFor={`bad-${line.productId}`}
                    >
                      <Input
                        id={`bad-${line.productId}`}
                        aria-label={`ชำรุด ${line.sku}`}
                        inputMode="numeric"
                        className="text-right tabular-nums"
                        value={line.damaged}
                        onChange={(event) =>
                          update(line.productId, {
                            damaged: event.target.value
                              .replace(/[^0-9]/g, "")
                              .slice(0, 7),
                          })
                        }
                        autoComplete="off"
                      />
                    </FormField>
                  </FormGrid>
                )}
              </li>
            ))}
          </ul>
        )}
        {overLimit ? (
          <p role="alert" className="text-base font-semibold text-danger">
            จำนวนรับคืนเกินจำนวนที่ส่งไป
          </p>
        ) : null}
      </FormSection>

      <div>
        <Button
          type="submit"
          className="h-12"
          disabled={!complete || busy}
          data-testid="return-save"
        >
          {busy ? "กำลังบันทึก…" : "บันทึกการรับคืน"}
        </Button>
      </div>
    </form>
  );
}

function linesOf(order: ReturnableOrder | null): Line[] {
  if (!order) return [];
  return order.lines.map((line) => ({
    productId: line.productId,
    sku: line.sku,
    name: line.name,
    unit: line.unit,
    trackSerial: line.trackSerial,
    trackLots: line.trackLots,
    maxQty: Math.max(line.shipped - line.returned, 0),
    lots: line.lots,
    lotId: line.lots.length === 1 ? (line.lots[0]?.id ?? "") : "",
    good: "",
    damaged: "",
    goodSerials: "",
    damagedSerials: "",
  }));
}
