import { z } from "zod";

// Feature switches (docs/phase-3b F10): lots and BBD, serial numbers, receiving by invoice, and
// the brand-owner portal. An admin changes them under /admin/settings; the database enforces them
// (FEATURE_DISABLED); the screens only HIDE what a switched-off feature needs. The values are read
// once per request on the server and passed to client components, which only use them to hide
// things: nothing here is trusted for enforcement.

export type Features = {
  lots: boolean;
  serials: boolean;
  invoiceReceiving: boolean;
  portal: boolean;
};

export const ALL_FEATURES_ON: Features = {
  lots: true,
  serials: true,
  invoiceReceiving: true,
  portal: true,
};

export type FeatureKey = keyof Features;

// The setting key of each switch, and the one-line Thai explanation shown to the admin.
export const FEATURE_DEFINITIONS: {
  key: FeatureKey;
  setting: string;
  label: string;
  hint: string;
}[] = [
  {
    key: "lots",
    setting: "feature_lots",
    label: "ล็อตและวันหมดอายุ (BBD)",
    hint: "ติดตามเลขล็อตและวันหมดอายุของสินค้า ปิดได้เมื่อไม่มีสินค้าที่ติดตามล็อตและมีสต็อกอยู่",
  },
  {
    key: "serials",
    setting: "feature_serials",
    label: "Serial Number",
    hint: "ติดตามเลขประจำเครื่องรายชิ้น ปิดได้เมื่อไม่มีสินค้า Serial ที่มีสต็อกอยู่",
  },
  {
    key: "invoiceReceiving",
    setting: "feature_invoice_receiving",
    label: "รับสินค้าตาม Invoice",
    hint: "สร้างใบรับ ใส่รายการตาม Invoice และเทียบกับที่รับจริง (การรับสินค้าด่วนยังใช้ได้เสมอ)",
  },
  {
    key: "portal",
    setting: "feature_portal",
    label: "หน้าเจ้าของสินค้า (Portal)",
    hint: "ให้เจ้าของสินค้าล็อกอินดูสต็อก เอกสาร และยอดขายของตัวเอง",
  },
];

const featuresSchema = z.object({
  lots: z.boolean(),
  serials: z.boolean(),
  invoice_receiving: z.boolean(),
  portal: z.boolean(),
});

// The answer of the database function app_features(). Anything unreadable counts as "on": the
// database still refuses what a switched-off feature needs.
export function parseFeatures(data: unknown): Features {
  const parsed = featuresSchema.safeParse(data);
  if (!parsed.success) return ALL_FEATURES_ON;
  return {
    lots: parsed.data.lots,
    serials: parsed.data.serials,
    invoiceReceiving: parsed.data.invoice_receiving,
    portal: parsed.data.portal,
  };
}
