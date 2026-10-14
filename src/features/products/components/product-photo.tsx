"use client";

import { CameraIcon, ImageIcon, Trash2Icon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { ProductThumb } from "@/components/product-thumb";
import { Button } from "@/components/ui/button";
import { compressImage, type CompressedImage } from "@/lib/image-compress";

// The photo of a product on the product form (docs/simple-flow F: product photo). A picture is taken
// or chosen, shrunk in the browser (long edge 1600 px, WebP) and kept here; it is uploaded after the
// product has been saved, because a new product has no id yet. Removing the photo is staged the same
// way. Nothing is sent while the form is only being filled in.

export type PhotoDraft = {
  staged: CompressedImage | null;
  removed: boolean;
};

export const NO_PHOTO_CHANGE: PhotoDraft = { staged: null, removed: false };

export function hasPhotoChange(draft: PhotoDraft): boolean {
  return draft.staged !== null || draft.removed;
}

// Sends the staged change of a saved product. Returns an error text, or null when it worked.
export async function savePhotoDraft(
  productId: string,
  draft: PhotoDraft,
): Promise<string | null> {
  try {
    if (draft.staged) {
      const form = new FormData();
      const extension = draft.staged.type === "image/webp" ? "webp" : "jpg";
      form.append(
        "file",
        new File([draft.staged.blob], `photo.${extension}`, {
          type: draft.staged.type,
        }),
      );
      const response = await fetch(`/api/products/${productId}/image`, {
        method: "POST",
        body: form,
      });
      const body = (await response.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
      } | null;
      return response.ok && body?.ok
        ? null
        : (body?.error ?? "อัปโหลดรูปไม่สำเร็จ");
    }
    if (draft.removed) {
      const response = await fetch(`/api/products/${productId}/image`, {
        method: "DELETE",
      });
      const body = (await response.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
      } | null;
      return response.ok && body?.ok ? null : (body?.error ?? "ลบรูปไม่สำเร็จ");
    }
    return null;
  } catch {
    return "ส่งรูปไม่สำเร็จ กรุณาตรวจสอบอินเทอร์เน็ต";
  }
}

export function ProductPhotoField({
  currentUrl,
  draft,
  onChange,
}: {
  // The link of the photo the product has now (null: none).
  currentUrl: string | null;
  draft: PhotoDraft;
  onChange: (draft: PhotoDraft) => void;
}) {
  const takeRef = useRef<HTMLInputElement>(null);
  const chooseRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A link for the picture that is waiting to be saved; released when it changes.
  const previewUrl = useMemo(
    () => (draft.staged ? URL.createObjectURL(draft.staged.blob) : null),
    [draft.staged],
  );
  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  async function pick(file: File | undefined) {
    if (!file) return;
    setError(null);
    if (!file.type.startsWith("image/")) {
      setError("กรุณาเลือกไฟล์รูปภาพ");
      return;
    }
    setBusy(true);
    try {
      const staged = await compressImage(file);
      onChange({ staged, removed: false });
    } catch {
      setError("เปิดรูปนี้ไม่ได้ กรุณาลองรูปอื่น");
    } finally {
      setBusy(false);
    }
  }

  const shown = draft.removed ? null : (previewUrl ?? currentUrl);
  const hasPhoto = shown !== null;

  return (
    <div
      className="flex flex-wrap items-center gap-4"
      data-testid="product-photo-field"
    >
      <ProductThumb url={shown} className="size-24" alt="รูปสินค้า" />
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="secondary"
            disabled={busy}
            onClick={() => takeRef.current?.click()}
          >
            <CameraIcon aria-hidden="true" />
            ถ่ายรูป
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={busy}
            onClick={() => chooseRef.current?.click()}
          >
            <ImageIcon aria-hidden="true" />
            {hasPhoto ? "เปลี่ยนรูป" : "เลือกรูป"}
          </Button>
          {hasPhoto ? (
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              onClick={() => onChange({ staged: null, removed: true })}
            >
              <Trash2Icon aria-hidden="true" />
              ลบรูป
            </Button>
          ) : null}
        </div>
        <p className="text-[14px] text-muted-foreground" role="status">
          {busy
            ? "กำลังย่อรูป…"
            : draft.staged
              ? "รูปจะถูกบันทึกเมื่อกด บันทึก"
              : draft.removed
                ? "รูปจะถูกลบเมื่อกด บันทึก"
                : "รูปถูกย่อในเครื่องก่อนอัปโหลด (ไม่เกิน 1600 พิกเซล)"}
        </p>
        {error ? (
          <p role="alert" className="text-base font-medium text-danger">
            {error}
          </p>
        ) : null}
      </div>
      <input
        ref={takeRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        tabIndex={-1}
        aria-label="ถ่ายรูปสินค้า"
        onChange={(event) => {
          void pick(event.target.files?.[0]);
          event.target.value = "";
        }}
      />
      <input
        ref={chooseRef}
        type="file"
        accept="image/*"
        className="sr-only"
        tabIndex={-1}
        aria-label="เลือกรูปสินค้า"
        data-testid="product-photo-input"
        onChange={(event) => {
          void pick(event.target.files?.[0]);
          event.target.value = "";
        }}
      />
    </div>
  );
}
