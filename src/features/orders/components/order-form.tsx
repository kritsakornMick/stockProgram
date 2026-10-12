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
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { CustomerOption } from "@/features/customers/queries";
import {
  availableAction,
  createOrderAction,
  searchProductsAction,
} from "@/features/orders/actions";
import type { ProductHit } from "@/features/orders/types";
import { lookupProductAction } from "@/features/stock/actions";
import { useRequestKey } from "@/features/stock/hooks";
import type { WarehouseOption } from "@/features/stock/queries";
import type { ActionError } from "@/lib/errors";
import { feedback } from "@/lib/feedback";
import { formatAmount } from "@/lib/money";

type Line = {
  product: ProductHit;
  qty: string;
  uom: string;
  price: string;
};

type Availability = { available: number; reserved: number; onHand: number };

const MAX_QTY = 100_000;

// The new order form. The customer and warehouse come first, then the recipient, then the lines:
// scan or type a SKU, a barcode or part of the name. Each line shows what is still available to
// promise (stock minus the units other open orders have reserved), taken from the server.
export function OrderForm({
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
  const [orderNo, setOrderNo] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [postcode, setPostcode] = useState("");
  const [note, setNote] = useState("");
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
      return [...current, { product, qty: "1", uom: product.unit, price: "" }];
    });
    feedback("success");
  }, []);

  async function runSearch() {
    const term = search.trim();
    if (!customerId) {
      setSearchMessage("กรุณาเลือกร้าน (เจ้าของสินค้า) ก่อน");
      feedback("error");
      return;
    }
    if (term === "") return;
    setSearchMessage(null);
    // An exact scan or SKU first.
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
        sellingPrice: match.sellingPrice,
        uoms: match.uoms,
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
      setSearchMessage(`ไม่พบสินค้า “${term}” ของร้านนี้`);
      feedback("error");
      return;
    }
    setHits(found.data);
  }

  function update(productId: string, patch: Partial<Line>) {
    setLines((current) =>
      current.map((line) =>
        line.product.id === productId ? { ...line, ...patch } : line,
      ),
    );
  }

  const qtyOf = (line: Line): number => {
    const typed = /^[0-9]{1,7}$/.test(line.qty) ? Number(line.qty) : 0;
    const pack = line.product.uoms.find((u) => u.uom === line.uom);
    return typed * (pack?.qtyPerUnit ?? 1);
  };

  const shortLines = useMemo(
    () =>
      lines.filter((line) => {
        const info = availability[line.product.id];
        return info !== undefined && qtyOf(line) > Math.max(info.available, 0);
      }),
    [lines, availability],
  );

  const request = {
    customerId,
    warehouseId,
    orderNo: orderNo.trim() || null,
    recipient: {
      name: name.trim(),
      phone: phone.trim() || null,
      address: address.trim(),
      postcode: postcode.trim() || null,
    },
    note: note.trim() || null,
    items: lines.map((line) => ({
      productId: line.product.id,
      qty: /^[0-9]{1,7}$/.test(line.qty) ? Number(line.qty) : 0,
      uom: line.uom === line.product.unit ? null : line.uom,
      unitPrice: line.price.trim() === "" ? null : line.price.trim(),
    })),
  };

  const complete =
    customerId !== "" &&
    warehouseId !== "" &&
    name.trim() !== "" &&
    address.trim() !== "" &&
    lines.length > 0 &&
    shortLines.length === 0 &&
    lines.every((line) => qtyOf(line) >= 1 && qtyOf(line) <= MAX_QTY);

  async function submit() {
    setBusy(true);
    setError(null);
    const result = await createOrderAction({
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
    toast.success(`สร้างออเดอร์ ${result.data.orderNo} แล้ว`);
    router.replace(`/orders/${result.data.id}`);
  }

  return (
    <form
      className="flex max-w-4xl flex-col gap-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (complete && !busy) void submit();
      }}
      data-testid="order-form"
    >
      {error ? (
        <div data-testid="order-error">
          <FormMessage>
            {error.message}
            {error.detail ? ` (${error.detail})` : ""}
          </FormMessage>
        </div>
      ) : null}

      <FormSection title="ออเดอร์">
        <FormGrid>
          <FormField
            label="ร้าน (เจ้าของสินค้า)"
            htmlFor="order-customer"
            required
          >
            <NativeSelect
              id="order-customer"
              value={customerId}
              onChange={(event) => {
                setCustomerId(event.target.value);
                setLines([]);
                setAvailability({});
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
          <FormField label="คลังที่จัดส่ง" htmlFor="order-warehouse" required>
            <NativeSelect
              id="order-warehouse"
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
          <FormField
            label="เลขที่ออเดอร์ของร้าน"
            htmlFor="order-no"
            hint="ถ้าไม่ใส่ ระบบสร้างเลขให้ (ORD-วันที่-ลำดับ)"
          >
            <Input
              id="order-no"
              value={orderNo}
              onChange={(event) => setOrderNo(event.target.value)}
              autoComplete="off"
              className="font-mono"
            />
          </FormField>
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

      <FormSection title="สินค้าในออเดอร์">
        <div className="flex flex-col gap-2">
          <label htmlFor="order-search" className="text-base font-semibold">
            สแกนหรือพิมพ์รหัสสินค้า / บาร์โค้ด / ชื่อ แล้วกด Enter
          </label>
          <div className="flex gap-2">
            <Input
              id="order-search"
              data-testid="order-search"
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
            ยังไม่มีสินค้า เลือกร้านแล้วสแกนหรือค้นหาสินค้า
          </p>
        ) : (
          <ul className="flex flex-col gap-3" data-testid="order-lines">
            {lines.map((line) => {
              const info = availability[line.product.id];
              const short =
                info !== undefined && qtyOf(line) > Math.max(info.available, 0);
              return (
                <li
                  key={line.product.id}
                  data-testid="order-line"
                  className="flex flex-col gap-3 rounded-md border border-border bg-card p-3 md:flex-row md:items-end"
                >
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
                        : `พร้อมขาย ${Math.max(info.available, 0).toLocaleString("th-TH")} ${line.product.unit} (มี ${info.onHand.toLocaleString("th-TH")} · จองแล้ว ${info.reserved.toLocaleString("th-TH")})${short ? " · ไม่พอ" : ""}`}
                    </p>
                  </div>
                  <label className="flex flex-col gap-1 text-[13px] font-semibold">
                    จำนวน
                    <Input
                      aria-label={`จำนวน ${line.product.sku}`}
                      value={line.qty}
                      inputMode="numeric"
                      className="w-28 text-right tabular-nums"
                      onChange={(event) =>
                        update(line.product.id, {
                          qty: event.target.value
                            .replace(/[^0-9]/g, "")
                            .slice(0, 7),
                        })
                      }
                      autoComplete="off"
                    />
                  </label>
                  {line.product.uoms.length > 0 ? (
                    <label className="flex flex-col gap-1 text-[13px] font-semibold">
                      หน่วย
                      <NativeSelect
                        aria-label={`หน่วย ${line.product.sku}`}
                        value={line.uom}
                        className="w-32"
                        onChange={(event) =>
                          update(line.product.id, { uom: event.target.value })
                        }
                      >
                        <option value={line.product.unit}>
                          {line.product.unit}
                        </option>
                        {line.product.uoms.map((pack) => (
                          <option key={pack.uom} value={pack.uom}>
                            {pack.uom} ×{pack.qtyPerUnit}
                          </option>
                        ))}
                      </NativeSelect>
                    </label>
                  ) : null}
                  <label className="flex flex-col gap-1 text-[13px] font-semibold">
                    ราคาต่อ {line.product.unit} (บาท)
                    <Input
                      aria-label={`ราคา ${line.product.sku}`}
                      value={line.price}
                      inputMode="decimal"
                      placeholder={
                        line.product.sellingPrice === null
                          ? "ไม่มีราคา"
                          : formatAmount(line.product.sellingPrice)
                      }
                      className="w-32 text-right tabular-nums"
                      onChange={(event) =>
                        update(line.product.id, {
                          price: event.target.value.replace(/[^0-9.]/g, ""),
                        })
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
            ลดจำนวนก่อนสร้างออเดอร์
          </p>
        ) : null}
      </FormSection>

      <MoreFields hasError={false}>
        <FormField label="หมายเหตุ" htmlFor="order-note">
          <Input
            id="order-note"
            value={note}
            onChange={(event) => setNote(event.target.value)}
            autoComplete="off"
          />
        </FormField>
      </MoreFields>

      <div>
        <Button
          type="submit"
          className="h-12"
          disabled={!complete || busy}
          data-testid="order-create"
        >
          {busy ? "กำลังสร้าง…" : "สร้างออเดอร์"}
        </Button>
      </div>
    </form>
  );
}
