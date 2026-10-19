"use client";

import { ListIcon } from "lucide-react";
import {
  useId,
  useImperativeHandle,
  useRef,
  useState,
  type KeyboardEvent,
  type Ref,
} from "react";

import { ScanInput, type ScanInputHandle } from "@/components/scan-input";
import { Button } from "@/components/ui/button";
import { useProductImages } from "@/features/products/use-product-images";
import { ProductOptionContent } from "@/features/stock/components/product-option";
import {
  ProductPickerDialog,
  type PickerCustomer,
} from "@/features/stock/components/product-picker-dialog";
import { useProductSuggestions } from "@/features/stock/components/use-product-suggestions";
import { SUGGEST_LIMIT } from "@/features/stock/product-suggest";
import type { ProductSuggestion } from "@/features/stock/types";
import { cn } from "@/lib/utils";

// The search field of the quick receive screen: the scan field (scanner + Enter, camera) that also
// suggests products while the user types (an ARIA combobox) and has a "เลือกจากรายการ" button that
// opens the product picker.
//  * Enter always scans what was typed (exact barcode or SKU, a name ...) unless the user moved
//    onto a suggestion with the arrow keys: a scanner never waits for the list.
//  * The list is shown under the field, in the page flow, so the page never clips it and a phone
//    keyboard does not cover it.
export function QuickSearch({
  customers,
  resetKey,
  onScan,
  onPick,
  ref,
}: {
  customers: PickerCustomer[];
  resetKey: number;
  onScan: (code: string) => void | Promise<void>;
  onPick: (item: ProductSuggestion) => void;
  ref?: Ref<ScanInputHandle>;
}) {
  const listId = useId();
  const field = useRef<ScanInputHandle>(null);
  useImperativeHandle(
    ref,
    () => ({
      focus: () => field.current?.focus(),
      clear: () => field.current?.clear(),
    }),
    [],
  );

  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const { items, ready, loading, failed } = useProductSuggestions({
    query: text,
    customerId: null,
    limit: SUGGEST_LIMIT,
    minChars: 1,
  });
  const images = useProductImages(items.map((item) => item.id));

  // The highlighted row belongs to one list of results; a new list starts with no highlight.
  const itemsKey = items.map((item) => item.id).join(",");
  const [highlight, setHighlight] = useState<{ key: string; index: number }>({
    key: "",
    index: -1,
  });
  const activeIndex =
    highlight.key === itemsKey && highlight.index < items.length
      ? highlight.index
      : -1;

  const hasText = text.trim() !== "";
  const showList = open && hasText;
  const listVisible = showList && items.length > 0;
  const optionId = (index: number) => `${listId}-option-${index}`;

  function pick(item: ProductSuggestion) {
    setOpen(false);
    field.current?.clear();
    onPick(item);
  }

  function move(step: 1 | -1) {
    const count = items.length;
    const next =
      activeIndex < 0
        ? step === 1
          ? 0
          : count - 1
        : (activeIndex + step + count) % count;
    setHighlight({ key: itemsKey, index: next });
  }

  function onKeyDownIntercept(event: KeyboardEvent<HTMLInputElement>) {
    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp":
        if (!hasText || !ready || items.length === 0) return false;
        event.preventDefault();
        setOpen(true);
        move(event.key === "ArrowDown" ? 1 : -1);
        return true;
      case "Escape":
        if (!showList) return false;
        event.preventDefault();
        setOpen(false);
        return true;
      case "Enter": {
        const chosen = items[activeIndex];
        if (!listVisible || !ready || !chosen) return false;
        event.preventDefault();
        pick(chosen);
        return true;
      }
      default:
        return false;
    }
  }

  const popup = showList ? (
    <div
      className="rounded-md border border-border bg-popover shadow-[0_4px_16px_rgb(26_26_26/0.12)]"
      data-testid="product-suggestions"
    >
      {items.length > 0 ? (
        <ul
          id={listId}
          role="listbox"
          aria-label="สินค้าที่ตรงกับที่พิมพ์"
          className="flex flex-col"
        >
          {items.map((item, index) => (
            <li
              key={item.id}
              id={optionId(index)}
              role="option"
              aria-selected={index === activeIndex}
              data-testid="product-suggestion"
              // Keep the focus in the field while the row is pressed.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => pick(item)}
              className={cn(
                "min-h-16 cursor-pointer border-b border-border px-3 py-2 last:border-b-0 hover:bg-primary-soft",
                index === activeIndex &&
                  "bg-primary-soft ring-2 ring-ring ring-inset",
              )}
            >
              <ProductOptionContent item={item} imageUrl={images[item.id]} />
            </li>
          ))}
        </ul>
      ) : (
        <p role="status" className="px-3 py-3 text-base text-muted-foreground">
          {failed
            ? "ค้นหาไม่สำเร็จ ลองใหม่อีกครั้ง"
            : loading
              ? "กำลังค้นหา…"
              : "ไม่พบสินค้าที่ตรงกัน (กด Enter เพื่อค้นหาต่อ)"}
        </p>
      )}
    </div>
  ) : null;

  return (
    <>
      <ScanInput
        ref={field}
        resetKey={resetKey}
        onScan={onScan}
        label="สแกนบาร์โค้ด หรือพิมพ์ชื่อ/รหัสสินค้า แล้วกด Enter"
        placeholder="สแกนหรือพิมพ์ แล้วกด Enter"
        holdFocus={!pickerOpen}
        onTextChange={(value) => {
          setText(value);
          setOpen(value.trim() !== "");
        }}
        onKeyDownIntercept={onKeyDownIntercept}
        onFieldFocus={() => setOpen(text.trim() !== "")}
        onFieldBlur={() => setOpen(false)}
        inputProps={{
          role: "combobox",
          "aria-autocomplete": "list",
          "aria-haspopup": "listbox",
          "aria-expanded": listVisible,
          "aria-controls": listVisible ? listId : undefined,
          "aria-activedescendant":
            listVisible && activeIndex >= 0 ? optionId(activeIndex) : undefined,
        }}
        actions={
          <Button
            type="button"
            variant="secondary"
            className="h-14 w-full px-4 md:w-auto"
            onClick={() => setPickerOpen(true)}
            data-testid="open-picker"
          >
            <ListIcon aria-hidden="true" />
            เลือกจากรายการ
          </Button>
        }
        popup={popup}
      />
      <ProductPickerDialog
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        customers={customers}
        onPick={(item) => {
          setPickerOpen(false);
          onPick(item);
        }}
      />
    </>
  );
}
