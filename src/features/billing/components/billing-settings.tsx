"use client";

import { SaveIcon } from "lucide-react";
import { useActionState, useEffect } from "react";
import { toast } from "sonner";

import { ActionForm } from "@/components/action-form";
import { FormField, FormGrid, FormMessage } from "@/components/form-controls";
import { SubmitButton } from "@/components/submit-button";
import { Input } from "@/components/ui/input";
import {
  updateCompanyProfileAction,
  updateVatAction,
} from "@/features/billing/actions";
import type { CompanyProfile } from "@/features/billing/types";

// Two small forms of /admin/settings: the VAT rate printed on invoices, and the seller block of the
// invoice header. While the profile still holds the placeholders a notice says so.
export function BillingSettings({
  vatRate,
  profile,
}: {
  vatRate: number;
  profile: CompanyProfile;
}) {
  const [vatState, vatAction] = useActionState(updateVatAction, null);
  const [profileState, profileAction] = useActionState(
    updateCompanyProfileAction,
    null,
  );
  const vatErrors = vatState?.ok === false ? vatState.fieldErrors : undefined;
  const profileErrors =
    profileState?.ok === false ? profileState.fieldErrors : undefined;

  useEffect(() => {
    if (vatState?.ok && vatState.message) toast.success(vatState.message);
  }, [vatState]);
  useEffect(() => {
    if (profileState?.ok && profileState.message)
      toast.success(profileState.message);
  }, [profileState]);

  return (
    <div className="flex flex-col gap-8" data-testid="billing-settings">
      <section className="flex max-w-xl flex-col gap-4">
        <h2 className="text-xl font-semibold">
          ภาษีมูลค่าเพิ่ม (ใบแจ้งค่าบริการ)
        </h2>
        <ActionForm
          action={vatAction}
          className="flex flex-col gap-4"
          noValidate
        >
          {vatState?.ok === false && vatState.error ? (
            <FormMessage>{vatState.error}</FormMessage>
          ) : null}
          <FormField
            label="อัตราภาษีมูลค่าเพิ่ม (%)"
            htmlFor="vatRate"
            hint="ใส่ 7 ถ้าบริษัทจดทะเบียนภาษีมูลค่าเพิ่ม ใส่ 0 ถ้ายังไม่จด ใบแจ้งจะคิดภาษีตามอัตรานี้"
            error={vatErrors?.vatRate}
          >
            <Input
              id="vatRate"
              name="vatRate"
              inputMode="decimal"
              defaultValue={String(vatRate)}
              data-testid="vat-rate"
              autoComplete="off"
            />
          </FormField>
          <div>
            <SubmitButton data-testid="vat-save">
              <SaveIcon aria-hidden="true" />
              บันทึกอัตราภาษี
            </SubmitButton>
          </div>
        </ActionForm>
      </section>

      <section className="flex max-w-3xl flex-col gap-4">
        <h2 className="text-xl font-semibold">
          ข้อมูลบริษัท (หัวใบแจ้งค่าบริการ)
        </h2>
        {profile.sample ? (
          <p
            className="rounded-md bg-warning-soft p-3 text-base text-warning-soft-foreground"
            data-testid="profile-sample-note"
          >
            ตอนนี้ยังเป็นข้อมูลตัวอย่าง กรอกข้อมูลจริงของบริษัทแล้วกดบันทึก
          </p>
        ) : null}
        <ActionForm
          action={profileAction}
          className="flex flex-col gap-4"
          noValidate
        >
          {profileState?.ok === false && profileState.error ? (
            <FormMessage>{profileState.error}</FormMessage>
          ) : null}
          <FormGrid>
            <FormField
              label="ชื่อบริษัท"
              htmlFor="company-name"
              required
              error={profileErrors?.name}
            >
              <Input
                id="company-name"
                name="name"
                defaultValue={profile.name}
                data-testid="company-name"
                autoComplete="off"
              />
            </FormField>
            <FormField
              label="เลขประจำตัวผู้เสียภาษี"
              htmlFor="company-tax"
              error={profileErrors?.taxId}
            >
              <Input
                id="company-tax"
                name="taxId"
                defaultValue={profile.taxId}
                inputMode="numeric"
                autoComplete="off"
              />
            </FormField>
            <FormField
              label="สำนักงานใหญ่ / สาขา"
              htmlFor="company-branch"
              error={profileErrors?.branch}
            >
              <Input
                id="company-branch"
                name="branch"
                defaultValue={profile.branch}
                autoComplete="off"
              />
            </FormField>
            <FormField
              label="เบอร์โทร"
              htmlFor="company-phone"
              error={profileErrors?.phone}
            >
              <Input
                id="company-phone"
                name="phone"
                defaultValue={profile.phone}
                autoComplete="off"
              />
            </FormField>
            <FormField
              label="อีเมล"
              htmlFor="company-email"
              error={profileErrors?.email}
            >
              <Input
                id="company-email"
                name="email"
                defaultValue={profile.email}
                autoComplete="off"
              />
            </FormField>
          </FormGrid>
          <FormField
            label="ที่อยู่"
            htmlFor="company-address"
            required
            error={profileErrors?.address}
          >
            <Input
              id="company-address"
              name="address"
              defaultValue={profile.address}
              data-testid="company-address"
              autoComplete="off"
            />
          </FormField>
          <FormField
            label="ข้อความเรื่องการชำระเงิน"
            htmlFor="company-payment"
            hint="พิมพ์ท้ายใบแจ้ง เช่น เลขบัญชีและกำหนดชำระ"
            error={profileErrors?.paymentNote}
          >
            <Input
              id="company-payment"
              name="paymentNote"
              defaultValue={profile.paymentNote}
              autoComplete="off"
            />
          </FormField>
          <div>
            <SubmitButton data-testid="company-save">
              <SaveIcon aria-hidden="true" />
              บันทึกข้อมูลบริษัท
            </SubmitButton>
          </div>
        </ActionForm>
      </section>
    </div>
  );
}
