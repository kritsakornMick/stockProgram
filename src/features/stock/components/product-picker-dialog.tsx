"use client";

import { useState } from "react";

import { FormField, NativeSelect } from "@/components/form-controls";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useProductImages } from "@/features/products/use-product-images";
import { ProductOptionContent } from "@/features/stock/components/product-option";
import { useProductSuggestions } from "@/features/stock/components/use-product-suggestions";
import type { ProductSuggestion } from "@/features/stock/types";

export type PickerCustomer = { id: string; code: string; name: string };

const PICKER_LIMIT = 40;

// "เลือกจากรายการ": a full-height sheet on a phone and a dialog on a desktop. The customer filter
// narrows the list, the search box narrows it further, a tap on a row picks the product. The
// customer chosen stays for the next time the sheet is opened (the same shop is received in a row).
export function ProductPickerDialog({
  open,
  onOpenChange,
  customers,
  onPick,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  customers: PickerCustomer[];
  onPick: (item: ProductSuggestion) => void;
}) {
  const [customerId, setCustomerId] = useState("");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-testid="product-picker"
        className="grid-rows-[auto_auto_minmax(0,1fr)] content-start max-sm:top-0 max-sm:left-0 max-sm:h-dvh max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-none max-sm:border-0 sm:h-[min(44rem,90vh)] sm:max-w-xl"
        // A mouse or keyboard opens straight into the search box; a touch does not (the phone
        // keyboard would hide the list).
        initialFocus={(type) =>
          type === "touch" ? false : document.getElementById("picker-search")
        }
        finalFocus={false}
      >
        <DialogHeader className="pr-20">
          <DialogTitle className="text-xl font-semibold">
            เลือกสินค้า
          </DialogTitle>
          <DialogDescription className="text-base">
            กรองตามเจ้าของสินค้า หรือค้นหา แล้วแตะสินค้าที่ต้องการรับเข้า
          </DialogDescription>
        </DialogHeader>
        <PickerBody
          customers={customers}
          customerId={customerId}
          onCustomerChange={setCustomerId}
          onPick={onPick}
        />
      </DialogContent>
    </Dialog>
  );
}

// Mounted only while the dialog is open, so nothing is fetched before it is needed and the search
// text starts empty every time.
function PickerBody({
  customers,
  customerId,
  onCustomerChange,
  onPick,
}: {
  customers: PickerCustomer[];
  customerId: string;
  onCustomerChange: (id: string) => void;
  onPick: (item: ProductSuggestion) => void;
}) {
  const [search, setSearch] = useState("");
  const { items, loading, failed } = useProductSuggestions({
    query: search,
    customerId: customerId || null,
    limit: PICKER_LIMIT,
    minChars: 0,
  });
  const images = useProductImages(items.map((item) => item.id));

  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label="เจ้าของสินค้า" htmlFor="picker-customer">
          <NativeSelect
            id="picker-customer"
            className="h-12"
            value={customerId}
            onChange={(event) => onCustomerChange(event.target.value)}
          >
            <option value="">ทุกเจ้าของสินค้า</option>
            {customers.map((customer) => (
              <option key={customer.id} value={customer.id}>
                {customer.code} · {customer.name}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField label="ค้นหา" htmlFor="picker-search">
          <Input
            id="picker-search"
            inputSize="lg"
            className="h-12"
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="ชื่อ หรือรหัสสินค้า"
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="search"
          />
        </FormField>
      </div>
      <div
        className="-mx-1 min-h-0 overflow-y-auto px-1"
        data-testid="picker-list"
      >
        {failed ? (
          <p role="alert" className="text-base font-medium text-danger">
            โหลดรายการสินค้าไม่สำเร็จ ลองใหม่อีกครั้ง
          </p>
        ) : items.length === 0 ? (
          <p role="status" className="text-base text-muted-foreground">
            {loading ? "กำลังโหลดรายการสินค้า…" : "ไม่พบสินค้าที่ตรงกัน"}
          </p>
        ) : (
          <>
            <ul className="flex flex-col gap-2" aria-label="รายการสินค้า">
              {items.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    data-testid="picker-item"
                    onClick={() => onPick(item)}
                    className="flex min-h-[4.5rem] w-full items-center rounded-md border border-border bg-card px-3 py-2 outline-none hover:bg-primary-soft focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <ProductOptionContent
                      item={item}
                      imageUrl={images[item.id]}
                    />
                  </button>
                </li>
              ))}
            </ul>
            {items.length >= PICKER_LIMIT ? (
              <p className="mt-3 text-sm text-muted-foreground">
                แสดง {PICKER_LIMIT} รายการแรก
                พิมพ์ในช่องค้นหาเพื่อหาสินค้าที่ต้องการ
              </p>
            ) : null}
          </>
        )}
      </div>
    </>
  );
}
