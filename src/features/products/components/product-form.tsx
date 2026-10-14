"use client";

import { ActionForm } from "@/components/action-form";
import { PackagePlusIcon, SaveIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import {
  FormField,
  FormGrid,
  FormMessage,
  FormSection,
  NativeSelect,
} from "@/components/form-controls";
import { MoreFields } from "@/components/more-fields";
import { useFeatures } from "@/components/features-provider";
import { LinkButton } from "@/components/link-button";
import { SubmitButton } from "@/components/submit-button";
import { Input } from "@/components/ui/input";
import type { CustomerTrackingOption } from "@/features/customers/queries";
import {
  createProductAction,
  updateProductAction,
} from "@/features/products/actions";
import {
  NO_PHOTO_CHANGE,
  ProductPhotoField,
  hasPhotoChange,
  savePhotoDraft,
  type PhotoDraft,
} from "@/features/products/components/product-photo";
import {
  ExplicitTrackingInputs,
  TrackingBoxes,
  useTrackingBoxes,
} from "@/features/products/components/tracking-boxes";

export type ProductDefaults = {
  id?: string;
  customerId?: string;
  customerLabel?: string;
  sku?: string;
  name?: string;
  description?: string | null;
  unit?: string;
  barcode?: string | null;
  reorderPoint?: number;
  // THB per base unit, as text; empty = none.
  standardCost?: string;
  // THB per base unit, as text; empty = no price, 0 = free goods.
  sellingPrice?: string;
  trackLots?: boolean;
  trackExpiry?: boolean;
  trackSerial?: boolean;
};

// Editing a product: the current value, changed explicitly.
function FlagSelect({
  id,
  label,
  hint,
  value,
  error,
}: {
  id: string;
  label: string;
  hint: string;
  value: boolean | undefined;
  error?: string;
}) {
  return (
    <FormField label={label} htmlFor={id} hint={hint} error={error}>
      <NativeSelect id={id} name={id} defaultValue={value ? "yes" : "no"}>
        <option value="yes">เปิด</option>
        <option value="no">ปิด</option>
      </NativeSelect>
    </FormField>
  );
}

export function ProductForm({
  mode,
  customers = [],
  serialDefault = false,
  defaults = {},
  photo = null,
}: {
  mode: "create" | "edit";
  customers?: CustomerTrackingOption[];
  // The photo controls: null when photos are not set up (R2 keys missing); otherwise the link of the
  // photo the product has now (null: none).
  photo?: { currentUrl: string | null } | null;
  // The app setting serial_default_new_products (used when the customer has no serial default)
  serialDefault?: boolean;
  defaults?: ProductDefaults;
}) {
  const router = useRouter();
  const features = useFeatures();
  const [state, formAction] = useActionState(
    mode === "create" ? createProductAction : updateProductAction,
    null,
  );
  const fieldErrors = state?.ok === false ? state.fieldErrors : undefined;
  const [customerId, setCustomerId] = useState(defaults.customerId ?? "");
  const tracking = useTrackingBoxes(
    customers.find((item) => item.id === customerId) ?? null,
    customerId,
    serialDefault,
  );

  const [draft, setDraft] = useState<PhotoDraft>(NO_PHOTO_CHANGE);
  const draftRef = useRef(draft);
  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);
  // One answer of the server is handled once (the effect can run twice in development).
  const handled = useRef<unknown>(null);

  useEffect(() => {
    if (!state?.ok || handled.current === state) return;
    handled.current = state;
    if (state.message) toast.success(state.message);
    const productId = mode === "create" ? state.data?.id : defaults.id;
    void (async () => {
      if (photo && productId && hasPhotoChange(draftRef.current)) {
        const problem = await savePhotoDraft(productId, draftRef.current);
        if (problem) {
          toast.error(`บันทึกสินค้าแล้ว แต่รูปไม่สำเร็จ: ${problem}`);
        } else {
          setDraft(NO_PHOTO_CHANGE);
        }
      }
      if (mode === "create" && productId) {
        router.replace(`/products/${productId}`);
      } else {
        router.refresh();
      }
    })();
  }, [state, mode, router, photo, defaults.id]);

  const moreHasError = Boolean(
    fieldErrors?.description ||
    fieldErrors?.barcode ||
    fieldErrors?.reorderPoint ||
    fieldErrors?.trackLots ||
    fieldErrors?.trackExpiry ||
    fieldErrors?.trackSerial,
  );

  return (
    <ActionForm
      action={formAction}
      className="flex max-w-3xl flex-col gap-4"
      noValidate
    >
      {state?.ok === false && state.error ? (
        <FormMessage>{state.error}</FormMessage>
      ) : null}
      {defaults.id ? (
        <input type="hidden" name="id" value={defaults.id} />
      ) : null}
      {mode === "create" ? (
        <ExplicitTrackingInputs explicit={tracking.explicit} />
      ) : null}

      {photo ? (
        <FormSection title="รูปสินค้า">
          <ProductPhotoField
            currentUrl={photo.currentUrl}
            draft={draft}
            onChange={setDraft}
          />
        </FormSection>
      ) : null}

      <FormSection title="ข้อมูลสินค้า">
        <FormGrid>
          {mode === "create" ? (
            <FormField
              label="เจ้าของสินค้า"
              htmlFor="customerId"
              required
              hint="เลือกแล้วเปลี่ยนภายหลังไม่ได้"
              error={fieldErrors?.customerId}
              className="md:col-span-2"
            >
              <NativeSelect
                id="customerId"
                name="customerId"
                value={customerId}
                onChange={(event) => setCustomerId(event.target.value)}
              >
                <option value="">เลือกเจ้าของสินค้า</option>
                {customers.map((customer) => (
                  <option key={customer.id} value={customer.id}>
                    {customer.code} · {customer.name}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
          ) : (
            <FormField
              label="เจ้าของสินค้า"
              htmlFor="customer-readonly"
              hint="เปลี่ยนไม่ได้ เพราะจะทำให้ประวัติสต็อกผิด"
              className="md:col-span-2"
            >
              <Input
                id="customer-readonly"
                value={defaults.customerLabel ?? ""}
                disabled
                readOnly
              />
            </FormField>
          )}
          <FormField
            label="รหัสสินค้า (ใช้เป็นบาร์โค้ด)"
            htmlFor="sku"
            required
            error={fieldErrors?.sku}
          >
            <Input
              id="sku"
              name="sku"
              defaultValue={defaults.sku ?? ""}
              className="font-mono"
              autoComplete="off"
            />
          </FormField>
          <FormField
            label="ชื่อสินค้า"
            htmlFor="name"
            required
            error={fieldErrors?.name}
          >
            <Input id="name" name="name" defaultValue={defaults.name ?? ""} />
          </FormField>
          <FormField
            label="หน่วยนับ"
            htmlFor="unit"
            hint="หน่วยฐานของสต็อกและรายงาน"
            error={fieldErrors?.unit}
          >
            <Input
              id="unit"
              name="unit"
              defaultValue={defaults.unit ?? "EA"}
              className="font-mono"
            />
          </FormField>
        </FormGrid>
      </FormSection>

      <FormSection title="ต้นทุนและราคา">
        <FormGrid>
          <FormField
            label="ต้นทุนมาตรฐาน (บาท/EA)"
            htmlFor="standardCost"
            hint="ใช้เป็นต้นทุนตั้งต้นตอนรับสินค้าที่ไม่ได้กรอกต้นทุน ไม่กรอกก็ได้"
            error={fieldErrors?.standardCost}
          >
            <Input
              id="standardCost"
              name="standardCost"
              inputMode="decimal"
              defaultValue={defaults.standardCost ?? ""}
              className="text-right tabular-nums"
              autoComplete="off"
            />
          </FormField>
          <FormField
            label="ราคาขาย (บาท/EA)"
            htmlFor="sellingPrice"
            hint="ใช้เป็นราคาตั้งต้นตอนเบิก/ขาย ใส่ 0 ได้ถ้าเป็นของแจก/ตัวอย่าง"
            error={fieldErrors?.sellingPrice}
          >
            <Input
              id="sellingPrice"
              name="sellingPrice"
              inputMode="decimal"
              defaultValue={defaults.sellingPrice ?? ""}
              className="text-right tabular-nums"
              autoComplete="off"
            />
          </FormField>
        </FormGrid>
      </FormSection>

      <MoreFields hasError={moreHasError}>
        <FormField
          label="คำอธิบาย"
          htmlFor="description"
          error={fieldErrors?.description}
        >
          <Input
            id="description"
            name="description"
            defaultValue={defaults.description ?? ""}
          />
        </FormField>
        <FormGrid>
          <FormField
            label="บาร์โค้ด (ถ้าไม่ใช่รหัสสินค้า)"
            htmlFor="barcode"
            error={fieldErrors?.barcode}
          >
            <Input
              id="barcode"
              name="barcode"
              inputMode="numeric"
              defaultValue={defaults.barcode ?? ""}
              className="font-mono"
            />
          </FormField>
          <FormField
            label="จุดสั่งเติม"
            htmlFor="reorderPoint"
            hint="แจ้งเตือนเมื่อสต็อกต่ำกว่าจำนวนนี้"
            error={fieldErrors?.reorderPoint}
          >
            <Input
              id="reorderPoint"
              name="reorderPoint"
              inputMode="numeric"
              defaultValue={String(defaults.reorderPoint ?? 0)}
            />
          </FormField>
        </FormGrid>
        {mode === "create" ? (
          <TrackingBoxes
            state={tracking.state}
            onChange={tracking.set}
            customerChosen={customerId !== ""}
          />
        ) : (
          <>
            {features.lots ? (
              <FormGrid>
                <FlagSelect
                  id="trackLots"
                  label="ติดตามล็อต"
                  hint="เก็บเลขล็อตการผลิตของสินค้า"
                  value={defaults.trackLots}
                  error={fieldErrors?.trackLots}
                />
                <FlagSelect
                  id="trackExpiry"
                  label="ติดตามวันหมดอายุ (BBD)"
                  hint="เก็บวันหมดอายุของแต่ละล็อต ต้องเปิดการติดตามล็อตด้วย"
                  value={defaults.trackExpiry}
                  error={fieldErrors?.trackExpiry}
                />
              </FormGrid>
            ) : null}
            {features.serials ? (
              <FlagSelect
                id="trackSerial"
                label="ติดตามเลขประจำเครื่อง (Serial)"
                hint="ต้องสแกนเลขประจำเครื่องทุกชิ้นตอนรับเข้าและตอนหยิบ เปลี่ยนไม่ได้เมื่อสินค้ามีสต็อกหรือประวัติ Serial แล้ว"
                value={defaults.trackSerial}
                error={fieldErrors?.trackSerial}
              />
            ) : null}
          </>
        )}
      </MoreFields>

      <div className="flex flex-wrap gap-2">
        <SubmitButton>
          {mode === "create" ? (
            <PackagePlusIcon aria-hidden="true" />
          ) : (
            <SaveIcon aria-hidden="true" />
          )}
          {mode === "create" ? "เพิ่มสินค้า" : "บันทึก"}
        </SubmitButton>
        <LinkButton
          href={
            mode === "edit" && defaults.id
              ? `/products/${defaults.id}`
              : "/products"
          }
          variant="secondary"
        >
          ยกเลิก
        </LinkButton>
      </div>
    </ActionForm>
  );
}
