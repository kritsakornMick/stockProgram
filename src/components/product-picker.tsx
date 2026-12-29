"use client";

import { ListIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { searchProductsAction } from "@/actions/stock";
import { NativeSelect } from "@/components/form-controls";
import { ProductThumb } from "@/components/product-thumb";
import {
  ScanInput,
  useScanCompletion,
  type ScanInputHandle,
} from "@/components/scan-input";
import { Button } from "@/components/ui/button";
import type { Category, PickedProduct } from "@/lib/queries";
import { formatPieces } from "@/lib/units";

// Choosing a product: scan its barcode, type part of its name, or open the list of a heading. Many
// products here (toys, bags, brochures) have no barcode, so the list matters as much as the scanner.
export function ProductPicker({
  kind,
  categories,
  onPick,
  onScan,
}: {
  kind: "in" | "out";
  categories: Category[];
  onPick: (product: PickedProduct) => void;
  onScan: (code: string) => Promise<void>;
}) {
  const [category, setCategory] = useState<number | null>(null);
  const [text, setText] = useState("");
  const [listOpen, setListOpen] = useState(false);
  const [found, setFound] = useState<PickedProduct[] | null>(null);
  const input = useRef<ScanInputHandle>(null);
  const { resetKey, scanCompleted } = useScanCompletion();
  const searching = listOpen || text.trim().length > 0;

  useEffect(() => {
    if (!searching) return;
    let current = true;
    // A scanner types a whole code in a few milliseconds: wait until the typing stops.
    const timer = window.setTimeout(async () => {
      const products = await searchProductsAction(text, category).catch(
        () => [],
      );
      if (current) setFound(products);
    }, 200);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [searching, text, category]);

  function close() {
    setListOpen(false);
    setFound(null);
    setText("");
    input.current?.clear();
  }

  function pick(product: PickedProduct) {
    close();
    onPick(product);
  }

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
      <ScanInput
        ref={input}
        resetKey={resetKey}
        label="เลือกสินค้า"
        placeholder="ยิงบาร์โค้ด หรือพิมพ์ชื่อสินค้า"
        onTextChange={(value) => {
          setText(value);
          if (value.trim() === "" && !listOpen) setFound(null);
        }}
        onScan={async (code) => {
          // Enter after typing part of a name that matches one product takes that product.
          const only = found?.length === 1 ? found[0] : null;
          if (only && only.code !== code) {
            pick(only);
          } else {
            close();
            await onScan(code);
          }
          scanCompleted();
        }}
      />
      <div className="flex flex-wrap items-center gap-2">
        <NativeSelect
          aria-label="หัวข้อ"
          value={category ?? ""}
          onChange={(event) => {
            setCategory(Number(event.target.value) || null);
            setListOpen(true);
          }}
          className="w-auto max-w-full"
        >
          <option value="">ทุกหัวข้อ</option>
          {categories.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </NativeSelect>
        <Button
          type="button"
          variant="secondary"
          aria-expanded={searching}
          onClick={() => (searching ? close() : setListOpen(true))}
        >
          <ListIcon aria-hidden="true" />
          {searching ? "ปิดรายการ" : "เลือกจากรายการ"}
        </Button>
      </div>
      {searching && found ? (
        found.length === 0 ? (
          <p className="py-2 text-muted-foreground">ไม่พบสินค้า</p>
        ) : (
          <ul
            aria-label="สินค้าที่พบ"
            className="max-h-96 divide-y divide-border overflow-y-auto rounded-lg border border-border"
          >
            {found.map((product) => (
              <li key={product.id}>
                <button
                  type="button"
                  onClick={() => pick(product)}
                  disabled={kind === "out" && product.qty === 0}
                  className="flex min-h-14 w-full items-center gap-3 px-3 py-2 text-left outline-none hover:bg-primary-soft focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:opacity-50 disabled:hover:bg-transparent"
                >
                  <ProductThumb file={product.imageFile} className="size-10" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">
                      {product.name}
                    </span>
                    <span className="block truncate text-[13px] text-muted-foreground">
                      <span className="font-mono">{product.code}</span> ·{" "}
                      {product.categoryName}
                    </span>
                  </span>
                  <span className="text-right text-[14px] font-medium">
                    {product.qty === 0
                      ? "หมด"
                      : formatPieces(product.qty, product)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )
      ) : null}
    </section>
  );
}
