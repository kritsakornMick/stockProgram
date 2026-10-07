import { z } from "zod";

// Label presets (docs prompt B5). Sizes are in millimetres; fonts in points.
export type LabelPresetKey = "50x30" | "40x25" | "a4";

export type LabelPreset = {
  key: LabelPresetKey;
  title: string;
  // One label per page for rolls; a grid for A4.
  grid: { columns: number; rows: number } | null;
  label: { width: number; height: number };
  page: string; // value of CSS `@page { size: ... }`
  qr: number;
  skuPt: number;
  textPt: number;
};

export const LABEL_PRESETS: Record<LabelPresetKey, LabelPreset> = {
  "50x30": {
    key: "50x30",
    title: "ม้วน 50×30 มม.",
    grid: null,
    label: { width: 50, height: 30 },
    page: "50mm 30mm",
    qr: 22,
    skuPt: 11,
    textPt: 8,
  },
  "40x25": {
    key: "40x25",
    title: "ม้วน 40×25 มม.",
    grid: null,
    label: { width: 40, height: 25 },
    page: "40mm 25mm",
    qr: 18,
    skuPt: 9,
    textPt: 6.5,
  },
  a4: {
    key: "a4",
    title: "แผ่น A4 (3×8)",
    grid: { columns: 3, rows: 8 },
    label: { width: 70, height: 37.125 },
    page: "A4",
    qr: 28,
    skuPt: 12,
    textPt: 9,
  },
};

export const MAX_LABELS = 1000;
export const MAX_COPIES = 100;

export const presetSchema = z.enum(["50x30", "40x25", "a4"]).catch("50x30");

export const copiesSchema = z
  .string()
  .regex(/^[0-9]{1,3}$/)
  .transform(Number)
  .pipe(z.number().int().min(1).max(MAX_COPIES))
  .catch(1);

// "id1,id2,..." from the URL: unique UUIDs, at most 200, in the given order.
export const idListSchema = z
  .string()
  .transform((value) =>
    value
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean),
  )
  .pipe(z.array(z.string().uuid()).min(1).max(200))
  .transform((ids) => [...new Set(ids)]);

export type LabelData =
  | {
      kind: "product";
      qr: string;
      sku: string;
      name: string;
      customerCode: string;
    }
  | { kind: "location"; qr: string; code: string; warehouseCode: string }
  | { kind: "serial"; qr: string; serial: string; sku: string };
