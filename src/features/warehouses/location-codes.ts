import { z } from "zod";

// Bulk location codes: zone "A", rows 1-10 and levels 1-5 give A-01-01 ... A-10-05.
// Used by the form (live preview of the count) and by the server action (the real check).

export const MAX_BULK_LOCATIONS = 2000;

const level = (label: string) =>
  z
    .string()
    .trim()
    .regex(/^[0-9]{1,2}$/, `${label} ต้องเป็นตัวเลข 1-99`)
    .transform(Number)
    .pipe(
      z
        .number()
        .int()
        .min(1, `${label} ต้องเป็นตัวเลข 1-99`)
        .max(99, `${label} ต้องเป็นตัวเลข 1-99`),
    );

export const bulkLocationSchema = z
  .object({
    zone: z
      .string()
      .trim()
      .toUpperCase()
      .regex(
        /^[A-Z0-9]{1,6}$/,
        "โซนต้องเป็นตัวอักษรอังกฤษหรือตัวเลข 1-6 ตัว เช่น A",
      ),
    rowFrom: level("แถวเริ่มต้น"),
    rowTo: level("แถวสิ้นสุด"),
    levelFrom: level("ชั้นเริ่มต้น"),
    levelTo: level("ชั้นสิ้นสุด"),
  })
  .superRefine((value, ctx) => {
    if (value.rowTo < value.rowFrom) {
      ctx.addIssue({
        code: "custom",
        path: ["rowTo"],
        message: "แถวสิ้นสุดต้องไม่น้อยกว่าแถวเริ่มต้น",
      });
    }
    if (value.levelTo < value.levelFrom) {
      ctx.addIssue({
        code: "custom",
        path: ["levelTo"],
        message: "ชั้นสิ้นสุดต้องไม่น้อยกว่าชั้นเริ่มต้น",
      });
    }
    const count = locationCount(value);
    if (count > MAX_BULK_LOCATIONS) {
      ctx.addIssue({
        code: "custom",
        path: ["rowTo"],
        message: `สร้างได้ครั้งละไม่เกิน ${MAX_BULK_LOCATIONS} ตำแหน่ง (ตอนนี้ ${count})`,
      });
    }
  });

export type BulkLocationInput = z.infer<typeof bulkLocationSchema>;

export function locationCount(range: {
  rowFrom: number;
  rowTo: number;
  levelFrom: number;
  levelTo: number;
}): number {
  const rows = Math.max(0, range.rowTo - range.rowFrom + 1);
  const levels = Math.max(0, range.levelTo - range.levelFrom + 1);
  return rows * levels;
}

const pad = (value: number) => String(value).padStart(2, "0");

export function generateLocationCodes(range: BulkLocationInput): string[] {
  const codes: string[] = [];
  for (let row = range.rowFrom; row <= range.rowTo; row++) {
    for (let level = range.levelFrom; level <= range.levelTo; level++) {
      codes.push(`${range.zone}-${pad(row)}-${pad(level)}`);
    }
  }
  return codes;
}
