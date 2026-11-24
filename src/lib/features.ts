import { z } from "zod";

// Feature switches (docs/phase-3b F10, docs/simple-flow-contracts.md): lots and BBD, serial numbers,
// receiving by invoice, the brand-owner portal, and the five that hide the larger system (the
// orders pipeline, stock counts, billing, pack sizes, the advanced warehouse tools). An admin changes them under /admin/settings; the database enforces them
// (FEATURE_DISABLED); the screens only HIDE what a switched-off feature needs. The values are read
// once per request on the server and passed to client components, which only use them to hide
// things: nothing here is trusted for enforcement.

export type Features = {
  lots: boolean;
  serials: boolean;
  invoiceReceiving: boolean;
  portal: boolean;
  orders: boolean;
  counts: boolean;
  billing: boolean;
  packSizes: boolean;
  advancedTools: boolean;
  consumers: boolean;
};

export const ALL_FEATURES_ON: Features = {
  lots: true,
  serials: true,
  invoiceReceiving: true,
  portal: true,
  orders: true,
  counts: true,
  billing: true,
  packSizes: true,
  advancedTools: true,
  consumers: true,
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
    key: "consumers",
    setting: "feature_consumers",
    label: "ฐานข้อมูลผู้บริโภค",
    hint: "รายชื่อสมาชิก แคมเปญ เส้นทางสมาชิก และรายงาน เจ้าของสินค้าเห็นเฉพาะแบรนด์ตนเอง",
  },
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
    hint: "ให้เจ้าของสินค้าล็อกอินดูสต็อก การรับสินค้า และการส่งของออกของตัวเอง",
  },
  {
    key: "orders",
    setting: "feature_orders",
    label: "ออเดอร์ (หยิบ แพ็ก ส่ง รับคืน)",
    hint: "ระบบออเดอร์แบบเต็ม ปิดไว้ถ้าใช้แค่หน้า ส่งของออก เมนูและหน้าที่เกี่ยวข้องจะซ่อน ข้อมูลเดิมยังอยู่",
  },
  {
    key: "counts",
    setting: "feature_counts",
    label: "นับสต็อก",
    hint: "ใบนับสต็อกและการอนุมัติผลต่าง ข้อมูลเดิมยังอยู่เมื่อปิด",
  },
  {
    key: "billing",
    setting: "feature_billing",
    label: "ค่าบริการและใบแจ้งหนี้",
    hint: "อัตราค่าบริการและใบแจ้งค่าบริการรายเดือน ข้อมูลเดิมยังอยู่เมื่อปิด",
  },
  {
    key: "packSizes",
    setting: "feature_pack_sizes",
    label: "หน่วยบรรจุ (ลัง/แพ็ก)",
    hint: "ตั้งหน่วยบรรจุของสินค้าและใส่จำนวนเป็นลัง ปิดไว้ถ้านับเป็นชิ้นอย่างเดียว",
  },
  {
    key: "advancedTools",
    setting: "feature_advanced_tools",
    label: "เครื่องมือเพิ่มเติมของคลัง",
    hint: "ย้ายสต็อกระหว่างชั้น พิมพ์ป้าย QR สแกนค้นหา นำเข้าสต็อกจากไฟล์ จัดการตำแหน่งในคลัง ปรับต้นทุน และรายงานขาย มูลค่า อายุสินค้า สินค้าใกล้หมดอายุ รายงานรูปแบบลูกค้า ปิดไว้ถ้าใช้แค่รับสินค้า ส่งของออก และดูสต็อก",
  },
];

// The five newer keys count as "on" when the database does not send them (an older answer).
const featuresSchema = z.object({
  lots: z.boolean(),
  serials: z.boolean(),
  invoice_receiving: z.boolean(),
  portal: z.boolean(),
  orders: z.boolean().default(true),
  counts: z.boolean().default(true),
  billing: z.boolean().default(true),
  pack_sizes: z.boolean().default(true),
  advanced_tools: z.boolean().default(true),
  consumers: z.boolean().default(false),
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
    orders: parsed.data.orders,
    counts: parsed.data.counts,
    billing: parsed.data.billing,
    packSizes: parsed.data.pack_sizes,
    advancedTools: parsed.data.advanced_tools,
    consumers: parsed.data.consumers,
  };
}
