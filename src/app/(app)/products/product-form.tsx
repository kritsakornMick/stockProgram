"use client";

import { ImagePlusIcon, SaveIcon, Trash2Icon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";

import {
  removePhotoAction,
  savePhotoAction,
  saveProductAction,
} from "@/actions/products";
import {
  FormField,
  FormGrid,
  FormMessage,
  FormSection,
  NativeSelect,
} from "@/components/form-controls";
import { LinkButton } from "@/components/link-button";
import { ProductThumb } from "@/components/product-thumb";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useHydrated } from "@/components/use-hydrated";
import { compressImage } from "@/lib/image-compress";
import type { Category, ProductRow } from "@/lib/queries";

// null: the box is empty; NaN: it holds something that is not a whole number.
function optionalNumber(text: string): number | null {
  const value = text.replace(/,/g, "").trim();
  if (value === "") return null;
  return /^\d+$/.test(value) ? Number(value) : NaN;
}

type Photo = { blob: Blob; url: string } | "remove" | null;

export function ProductForm({
  categories,
  product,
  defaultCategory,
}: {
  categories: Category[];
  product: ProductRow | null;
  defaultCategory: number | null;
}) {
  const router = useRouter();
  const hydrated = useHydrated();
  const [categoryId, setCategoryId] = useState(
    product?.categoryId ?? defaultCategory,
  );
  const [code, setCode] = useState(product?.code ?? "");
  const [name, setName] = useState(product?.name ?? "");
  const [barcode, setBarcode] = useState(product?.barcode ?? "");
  const [pack, setPack] = useState(String(product?.piecesPerPack ?? ""));
  const [carton, setCarton] = useState(String(product?.piecesPerCarton ?? ""));
  const [low, setLow] = useState(String(product?.lowStockAt || ""));
  const [note, setNote] = useState(product?.note ?? "");
  const [active, setActive] = useState(product?.isActive ?? true);
  // Until the person ticks or unticks it, the box follows the category.
  const [expiry, setExpiry] = useState<boolean | null>(
    product?.tracksExpiry ?? null,
  );
  const [photo, setPhoto] = useState<Photo>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const category = categories.find((item) => item.id === categoryId) ?? null;
  const tracksExpiry = expiry ?? category?.tracksExpiry ?? false;

  useEffect(
    () => () => {
      if (photo && photo !== "remove") URL.revokeObjectURL(photo.url);
    },
    [photo],
  );

  async function choosePhoto(file: File | undefined) {
    if (!file) return;
    try {
      const { blob } = await compressImage(file);
      setPhoto({ blob, url: URL.createObjectURL(blob) });
    } catch {
      toast.error("เปิดรูปนี้ไม่ได้ กรุณาเลือกรูป JPG หรือ PNG");
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (categoryId === null) {
      setError("กรุณาเลือกหัวข้อ");
      return;
    }
    const sizes = category?.usesPacks
      ? {
          piecesPerPack: optionalNumber(pack),
          piecesPerCarton: optionalNumber(carton),
        }
      : { piecesPerPack: null, piecesPerCarton: null };
    setBusy(true);
    setError(null);
    try {
      const result = await saveProductAction({
        id: product?.id ?? null,
        categoryId,
        code,
        name,
        barcode,
        ...sizes,
        tracksExpiry,
        lowStockAt: optionalNumber(low) ?? 0,
        note,
        isActive: active,
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      if (photo) {
        let saved;
        if (photo === "remove") saved = await removePhotoAction(result.id);
        else {
          const form = new FormData();
          form.set("photo", photo.blob);
          saved = await savePhotoAction(result.id, form);
        }
        if (!saved.ok) toast.error(`บันทึกสินค้าแล้ว แต่รูป: ${saved.error}`);
      }
      toast.success(product ? "บันทึกแล้ว" : "เพิ่มสินค้าแล้ว");
      router.push(`/products/${result.id}`);
    } catch {
      setError("เชื่อมต่อไม่สำเร็จ กรุณาลองใหม่");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      method="post"
      onSubmit={submit}
      className="flex max-w-3xl flex-col gap-4"
      noValidate
    >
      {error ? <FormMessage>{error}</FormMessage> : null}

      <FormSection title="ข้อมูลสินค้า">
        <FormField label="หัวข้อ" htmlFor="category" required>
          <NativeSelect
            id="category"
            value={categoryId ?? ""}
            onChange={(event) =>
              setCategoryId(Number(event.target.value) || null)
            }
          >
            <option value="">เลือกหัวข้อ</option>
            {categories.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name} ({item.description})
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField label="ชื่อสินค้า" htmlFor="name" required>
          <Input
            id="name"
            value={name}
            maxLength={200}
            onChange={(event) => setName(event.target.value)}
            autoComplete="off"
          />
        </FormField>
        <FormGrid>
          <FormField
            label="รหัสสินค้า"
            htmlFor="code"
            required={product !== null}
            hint={
              product ? undefined : "ถ้าไม่มีรหัส เว้นว่างไว้ ระบบจะตั้งให้"
            }
          >
            <Input
              id="code"
              value={code}
              maxLength={64}
              onChange={(event) => setCode(event.target.value)}
              className="font-mono uppercase"
              autoComplete="off"
            />
          </FormField>
          <FormField
            label="บาร์โค้ด"
            htmlFor="barcode"
            hint="ถ้ามี ยิงเครื่องสแกนใส่ช่องนี้ได้เลย"
          >
            <Input
              id="barcode"
              value={barcode}
              maxLength={64}
              onChange={(event) => setBarcode(event.target.value)}
              // A scanner presses Enter after the code: it must not send the form.
              onKeyDown={(event) => {
                if (event.key === "Enter") event.preventDefault();
              }}
              className="font-mono"
              autoComplete="off"
            />
          </FormField>
        </FormGrid>
      </FormSection>

      {category?.usesPacks ? (
        <FormSection title="ลัง แพ็ค ชิ้น">
          <p className="text-base text-muted-foreground">
            บอกว่า 1 แพ็คและ 1 ลังมีกี่ชิ้น แล้วรับเข้าหรือเบิกออกเป็นลังได้เลย
            ถ้าสินค้าไม่มีแพ็คหรือลัง ให้เว้นว่าง
          </p>
          <FormGrid>
            <FormField label="1 แพ็ค มีกี่ชิ้น" htmlFor="pack">
              <Input
                id="pack"
                inputMode="numeric"
                value={pack}
                onChange={(event) => setPack(event.target.value)}
              />
            </FormField>
            <FormField label="1 ลัง มีกี่ชิ้น" htmlFor="carton">
              <Input
                id="carton"
                inputMode="numeric"
                value={carton}
                onChange={(event) => setCarton(event.target.value)}
              />
            </FormField>
          </FormGrid>
        </FormSection>
      ) : null}

      <FormSection title="การเตือน">
        <FormField
          label="เตือนเมื่อเหลือไม่เกิน (ชิ้น)"
          htmlFor="low"
          hint="เว้นว่างถ้าไม่ต้องเตือน"
        >
          <Input
            id="low"
            inputMode="numeric"
            value={low}
            onChange={(event) => setLow(event.target.value)}
            className="max-w-48"
          />
        </FormField>
        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            checked={tracksExpiry}
            onChange={(event) => setExpiry(event.target.checked)}
            className="mt-1 size-6 shrink-0 accent-primary"
          />
          <span>
            <span className="block text-base font-semibold">
              เก็บวันหมดอายุ
            </span>
            <span className="text-sm text-muted-foreground">
              ต้องใส่วันหมดอายุทุกครั้งที่รับเข้า
              และระบบจะเบิกของที่หมดอายุก่อนออกไปก่อน
            </span>
          </span>
        </label>
      </FormSection>

      <FormSection title="รูปและหมายเหตุ">
        <div className="flex flex-wrap items-center gap-4">
          {photo && photo !== "remove" ? (
            // eslint-disable-next-line @next/next/no-img-element -- a picture that is still in the browser
            <img
              src={photo.url}
              alt="รูปที่เลือก"
              className="size-24 rounded-lg object-cover"
            />
          ) : (
            <ProductThumb
              file={photo === "remove" ? null : (product?.imageFile ?? null)}
              className="size-24"
            />
          )}
          <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-border bg-secondary px-4 font-semibold text-secondary-foreground focus-within:ring-2 focus-within:ring-ring hover:bg-primary-soft">
            <ImagePlusIcon className="size-5" aria-hidden="true" />
            เลือกรูป
            <input
              type="file"
              accept="image/*"
              className="sr-only"
              onChange={(event) => {
                void choosePhoto(event.target.files?.[0]);
                event.target.value = "";
              }}
            />
          </label>
          {photo !== "remove" && (photo || product?.imageFile) ? (
            <Button
              type="button"
              variant="ghost"
              onClick={() => setPhoto(product?.imageFile ? "remove" : null)}
            >
              <Trash2Icon aria-hidden="true" />
              ลบรูป
            </Button>
          ) : null}
        </div>
        <FormField label="หมายเหตุ" htmlFor="note">
          <Input
            id="note"
            value={note}
            maxLength={500}
            onChange={(event) => setNote(event.target.value)}
            autoComplete="off"
          />
        </FormField>
        {product ? (
          <label className="flex items-start gap-3">
            <input
              type="checkbox"
              checked={active}
              onChange={(event) => setActive(event.target.checked)}
              className="mt-1 size-6 shrink-0 accent-primary"
            />
            <span>
              <span className="block text-base font-semibold">ใช้งานอยู่</span>
              <span className="text-sm text-muted-foreground">
                เอาออกเมื่อเลิกใช้สินค้านี้ ประวัติยังอยู่ครบ
                (ต้องไม่มีของเหลือในสต็อก)
              </span>
            </span>
          </label>
        ) : null}
      </FormSection>

      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="lg" disabled={busy || !hydrated}>
          <SaveIcon aria-hidden="true" />
          {busy ? "กำลังบันทึก…" : product ? "บันทึก" : "เพิ่มสินค้า"}
        </Button>
        <LinkButton
          size="lg"
          variant="secondary"
          href={product ? `/products/${product.id}` : "/products"}
        >
          ยกเลิก
        </LinkButton>
      </div>
    </form>
  );
}
