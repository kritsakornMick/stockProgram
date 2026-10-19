"use client";

import { PlusIcon, SearchIcon, Trash2Icon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import {
  FormField,
  FormGrid,
  FormMessage,
  FormSection,
  NativeSelect,
} from "@/components/form-controls";
import { MoreFields } from "@/components/more-fields";
import { ProductThumb } from "@/components/product-thumb";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { CustomerOption } from "@/features/customers/queries";
import {
  availableAction,
  searchProductsAction,
} from "@/features/orders/actions";
import type { ProductHit } from "@/features/orders/types";
import { useProductImages } from "@/features/products/use-product-images";
import { createShipmentAction } from "@/features/shipments/actions";
import {
  CarrierSelect,
  carrierValue,
} from "@/features/shipments/components/carrier-fields";
import {
  MAX_SHIPMENT_QTY,
  TRACKING_PATTERN,
} from "@/features/shipments/schemas";
import { lookupProductAction } from "@/features/stock/actions";
import { useRequestKey } from "@/features/stock/hooks";
import type { WarehouseOption } from "@/features/stock/queries";
import type { ActionError } from "@/lib/errors";
import { feedback } from "@/lib/feedback";

type Line = { product: ProductHit; qty: string };
type Availability = { available: number; reserved: number; onHand: number };

// The "สร้างรายการส่ง" form: the customer, the recipient, an optional carrier with its tracking
// number, and the lines (scan or type a code, a barcode or part of the name, then a quantity).
// Saving takes the goods out of stock at once (FEFO, chosen by the server) through ship_out.
export function ShipmentForm({
  customers,
  warehouses,
  defaultCustomerId = "",
}: {
  customers: CustomerOption[];
  warehouses: WarehouseOption[];
  defaultCustomerId?: string;
}) {
  const router = useRouter();
  const [customerId, setCustomerId] = useState(defaultCustomerId);
  const [warehouseId, setWarehouseId] = useState(
    warehouses.length === 1 ? (warehouses[0]?.id ?? "") : "",
  );
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [postcode, setPostcode] = useState("");
  const [carrierChoice, setCarrierChoice] = useState("");
  const [carrierOther, setCarrierOther] = useState("");
  const [tracking, setTracking] = useState("");
  const [note, setNote] = useState("");
  const [activityRef, setActivityRef] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [search, setSearch] = useState("");
  const [hits, setHits] = useState<ProductHit[] | null>(null);
  const [searchMessage, setSearchMessage] = useState<string | null>(null);
  const [availability, setAvailability] = useState<
    Record<string, Availability>
  >({});
  const [error, setError] = useState<ActionError | null>(null);
  const [busy, setBusy] = useState(false);
  const { keyFor, done } = useRequestKey();

  const productIdsKey = lines.map((line) => line.product.id).join(",");
  const images = useProductImages(lines.map((line) => line.product.id));

  useEffect(() => {
    if (!warehouseId || productIdsKey === "") return;
    let cancelled = false;
    void availableAction({
      warehouseId,
      productIds: productIdsKey.split(","),
    }).then((result) => {
      if (cancelled || !result.ok) return;
      setAvailability(
        Object.fromEntries(
          result.data.map((row) => [
            row.productId,
            {
              available: row.available,
              reserved: row.reserved,
              onHand: row.onHand,
            },
          ]),
        ),
      );
    });
    return () => {
      cancelled = true;
    };
  }, [warehouseId, productIdsKey]);

  const addProduct = useCallback((product: ProductHit) => {
    setHits(null);
    setSearch("");
    setSearchMessage(null);
    setLines((current) => {
      if (current.some((line) => line.product.id === product.id)) {
        return current.map((line) =>
          line.product.id === product.id
            ? { ...line, qty: String(Number(line.qty || "0") + 1) }
            : line,
        );
      }
      return [...current, { product, qty: "1" }];
    });
    feedback("success");
  }, []);

  async function runSearch() {
    const term = search.trim();
    if (!customerId) {
      setSearchMessage("กรุณาเลือกเจ้าของสินค้าก่อน");
      feedback("error");
      return;
    }
    if (term === "") return;
    setSearchMessage(null);
    // An exact scan or code first.
    const exact = await lookupProductAction({ code: term, customerId });
    if (exact.ok && exact.data.length === 1 && exact.data[0]) {
      const match = exact.data[0];
      if (!match.isActive) {
        setSearchMessage(`สินค้า ${match.sku} ถูกปิดใช้งานอยู่`);
        feedback("error");
        return;
      }
      addProduct({
        id: match.id,
        sku: match.sku,
        name: match.name,
        unit: match.unit,
        sellingPrice: null,
        uoms: [],
      });
      return;
    }
    const found = await searchProductsAction({ customerId, q: term });
    if (!found.ok) {
      setSearchMessage(found.error.message);
      feedback("error");
      return;
    }
    if (found.data.length === 0) {
      setSearchMessage(`ไม่พบสินค้า “${term}” ของเจ้าของสินค้านี้`);
      feedback("error");
      return;
    }
    setHits(found.data);
  }

  const qtyOf = (line: Line): number =>
    /^[0-9]{1,7}$/.test(line.qty) ? Number(line.qty) : 0;

  const shortLines = useMemo(
    () =>
      lines.filter((line) => {
        const info = availability[line.product.id];
        return info !== undefined && qtyOf(line) > Math.max(info.available, 0);
      }),
    [lines, availability],
  );

  const carrier = carrierValue(carrierChoice, carrierOther);
  const trackingText = tracking.trim();
  const trackingProblem =
    trackingText !== "" && !TRACKING_PATTERN.test(trackingText)
      ? "เลขพัสดุใช้ได้เฉพาะตัวอักษร ตัวเลข และขีดกลาง (3-40 ตัว)"
      : carrier !== "" && trackingText === ""
        ? "กรอกเลขพัสดุให้ครบ หรือเว้นว่างทั้งขนส่งและเลขพัสดุ"
        : carrier === "" && trackingText !== ""
          ? "เลือกขนส่งให้ครบ หรือเว้นว่างทั้งขนส่งและเลขพัสดุ"
          : undefined;

  const request = {
    customerId,
    warehouseId,
    recipient: {
      name: name.trim(),
      phone: phone.trim() || null,
      address: address.trim(),
      postcode: postcode.trim() || null,
    },
    carrier: carrier || null,
    tracking: trackingText || null,
    note: note.trim() || null,
    activityRef: activityRef.trim() || null,
    lines: lines.map((line) => ({
      productId: line.product.id,
      qty: qtyOf(line),
    })),
  };

  const complete =
    customerId !== "" &&
    warehouseId !== "" &&
    name.trim() !== "" &&
    address.trim() !== "" &&
    trackingProblem === undefined &&
    lines.length > 0 &&
    shortLines.length === 0 &&
    lines.every((line) => qtyOf(line) >= 1 && qtyOf(line) <= MAX_SHIPMENT_QTY);

  async function submit() {
    setBusy(true);
    setError(null);
    const result = await createShipmentAction({
      ...request,
      idempotencyKey: keyFor(JSON.stringify(request)),
    });
    setBusy(false);
    if (!result.ok) {
      feedback("error");
      setError(result.error);
      return;
    }
    done();
    feedback("success");
    toast.success(`สร้างรายการส่ง ${result.data.issueNo} แล้ว`);
    router.replace(`/shipments/${result.data.issueId}`);
  }

  return (
    <form
      className="flex max-w-4xl flex-col gap-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (complete && !busy) void submit();
      }}
      data-testid="shipment-form"
    >
      {error ? (
        <div data-testid="shipment-error">
          <FormMessage>
            {error.message}
            {error.detail ? ` (${error.detail})` : ""}
          </FormMessage>
        </div>
      ) : null}

      <FormSection title="เจ้าของสินค้า">
        <FormGrid>
          <FormField label="เจ้าของสินค้า" htmlFor="shipment-customer" required>
            <NativeSelect
              id="shipment-customer"
              value={customerId}
              onChange={(event) => {
                setCustomerId(event.target.value);
                setLines([]);
                setAvailability({});
              }}
            >
              <option value="">เลือกเจ้าของสินค้า</option>
              {customers.map((customer) => (
                <option key={customer.id} value={customer.id}>
                  {customer.code} · {customer.name}
                </option>
              ))}
            </NativeSelect>
          </FormField>
          {warehouses.length > 1 ? (
            <FormField
              label="คลังที่ส่งออก"
              htmlFor="shipment-warehouse"
              required
            >
              <NativeSelect
                id="shipment-warehouse"
                value={warehouseId}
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
          ) : null}
        </FormGrid>
      </FormSection>

      <FormSection title="ผู้รับ">
        <FormGrid>
          <FormField label="ชื่อผู้รับ" htmlFor="recipient-name" required>
            <Input
              id="recipient-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              autoComplete="off"
            />
          </FormField>
          <FormField label="เบอร์โทร" htmlFor="recipient-phone">
            <Input
              id="recipient-phone"
              value={phone}
              inputMode="tel"
              onChange={(event) => setPhone(event.target.value)}
              autoComplete="off"
            />
          </FormField>
          <FormField label="ที่อยู่จัดส่ง" htmlFor="recipient-address" required>
            <Input
              id="recipient-address"
              value={address}
              onChange={(event) => setAddress(event.target.value)}
              autoComplete="off"
            />
          </FormField>
          <FormField label="รหัสไปรษณีย์" htmlFor="recipient-postcode">
            <Input
              id="recipient-postcode"
              value={postcode}
              inputMode="numeric"
              maxLength={5}
              onChange={(event) =>
                setPostcode(event.target.value.replace(/[^0-9]/g, ""))
              }
              autoComplete="off"
            />
          </FormField>
        </FormGrid>
      </FormSection>

      <FormField label="กิจกรรม / แคมเปญ" htmlFor="shipment-activity">
        <Input
          id="shipment-activity"
          value={activityRef}
          maxLength={200}
          placeholder="เช่น แจกงาน Pet Expo"
          onChange={(event) => setActivityRef(event.target.value)}
        />
      </FormField>

      <FormSection title="สินค้าที่ส่ง">
        <div className="flex flex-col gap-2">
          <label htmlFor="shipment-search" className="text-base font-semibold">
            สแกนหรือพิมพ์รหัสสินค้า / ชื่อ แล้วกด Enter
          </label>
          <div className="flex gap-2">
            <Input
              id="shipment-search"
              data-testid="shipment-search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                event.preventDefault();
                void runSearch();
              }}
              autoComplete="off"
              className="h-12 flex-1 font-mono"
            />
            <Button
              type="button"
              variant="secondary"
              className="h-12"
              onClick={() => void runSearch()}
            >
              <SearchIcon aria-hidden="true" />
              ค้นหา
            </Button>
          </div>
          {searchMessage ? (
            <p role="alert" className="text-base font-medium text-danger">
              {searchMessage}
            </p>
          ) : null}
          {hits ? (
            <ul className="flex flex-col gap-2" aria-label="ผลการค้นหา">
              {hits.map((hit) => (
                <li key={hit.id}>
                  <Button
                    type="button"
                    variant="secondary"
                    className="h-12 w-full justify-start"
                    onClick={() => addProduct(hit)}
                  >
                    <PlusIcon aria-hidden="true" />
                    <span className="font-mono">{hit.sku}</span>
                    <span className="truncate">{hit.name}</span>
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>

        {lines.length === 0 ? (
          <p className="text-base text-muted-foreground">
            ยังไม่มีสินค้า เลือกเจ้าของสินค้าแล้วสแกนหรือค้นหาสินค้า
          </p>
        ) : (
          <ul className="flex flex-col gap-3" data-testid="shipment-lines">
            {lines.map((line) => {
              const info = availability[line.product.id];
              const short =
                info !== undefined && qtyOf(line) > Math.max(info.available, 0);
              return (
                <li
                  key={line.product.id}
                  data-testid="shipment-line"
                  className="flex flex-col gap-3 rounded-xl border border-border bg-card p-3 md:flex-row md:items-center"
                >
                  <ProductThumb
                    url={images[line.product.id]}
                    alt={line.product.name}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="font-mono text-base font-semibold">
                      {line.product.sku}
                    </p>
                    <p className="truncate text-base">{line.product.name}</p>
                    <p
                      data-testid="line-available"
                      className={
                        short
                          ? "text-[14px] font-semibold text-danger"
                          : "text-[14px] text-muted-foreground"
                      }
                    >
                      {info === undefined
                        ? warehouseId
                          ? "กำลังตรวจสต็อก…"
                          : "เลือกคลังเพื่อดูสต็อก"
                        : `ส่งได้ ${Math.max(info.available, 0).toLocaleString("th-TH")} ${line.product.unit} (มีในคลัง ${info.onHand.toLocaleString("th-TH")})${short ? " · ไม่พอ" : ""}`}
                    </p>
                  </div>
                  <label className="flex flex-col gap-1 text-[13px] font-semibold">
                    จำนวน ({line.product.unit})
                    <Input
                      aria-label={`จำนวน ${line.product.sku}`}
                      value={line.qty}
                      inputMode="numeric"
                      className="w-28 text-right tabular-nums"
                      onChange={(event) =>
                        setLines((current) =>
                          current.map((item) =>
                            item.product.id === line.product.id
                              ? {
                                  ...item,
                                  qty: event.target.value
                                    .replace(/[^0-9]/g, "")
                                    .slice(0, 7),
                                }
                              : item,
                          ),
                        )
                      }
                      autoComplete="off"
                    />
                  </label>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() =>
                      setLines((current) =>
                        current.filter(
                          (item) => item.product.id !== line.product.id,
                        ),
                      )
                    }
                  >
                    <Trash2Icon aria-hidden="true" />
                    เอาออก
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
        {shortLines.length > 0 ? (
          <p role="alert" className="text-base font-semibold text-danger">
            สินค้า {shortLines.length.toLocaleString("th-TH")} รายการมีไม่พอ
            ลดจำนวนก่อนสร้างรายการส่ง
          </p>
        ) : null}
      </FormSection>

      <MoreFields
        label="เพิ่มเติม (ขนส่งและเลขพัสดุ หมายเหตุ)"
        hasError={trackingProblem !== undefined}
      >
        <FormGrid>
          <CarrierSelect
            idPrefix="shipment"
            choice={carrierChoice}
            otherName={carrierOther}
            onChoice={setCarrierChoice}
            onOtherName={setCarrierOther}
            optional
          />
          <FormField
            label="เลขพัสดุ"
            htmlFor="shipment-tracking"
            hint="ใส่ขนส่งและเลขพัสดุพร้อมกัน รายการจะเป็น ส่งแล้ว ถ้าไม่ใส่ จะเป็น รอส่ง และใส่ภายหลังได้"
            error={trackingProblem}
          >
            <Input
              id="shipment-tracking"
              value={tracking}
              onChange={(event) => setTracking(event.target.value)}
              autoComplete="off"
              className="font-mono"
            />
          </FormField>
        </FormGrid>
        <FormField label="หมายเหตุ" htmlFor="shipment-note">
          <Input
            id="shipment-note"
            value={note}
            maxLength={1000}
            onChange={(event) => setNote(event.target.value)}
            autoComplete="off"
          />
        </FormField>
      </MoreFields>

      <div>
        <Button
          type="submit"
          disabled={!complete || busy}
          data-testid="shipment-submit"
        >
          {busy ? "กำลังบันทึก…" : "สร้างรายการส่ง"}
        </Button>
      </div>
    </form>
  );
}
