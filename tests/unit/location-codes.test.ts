import { describe, expect, it } from "vitest";

import {
  MAX_BULK_LOCATIONS,
  bulkLocationSchema,
  generateLocationCodes,
  locationCount,
} from "@/features/warehouses/location-codes";

const input = (overrides: Record<string, string> = {}) => ({
  zone: "a",
  rowFrom: "1",
  rowTo: "10",
  levelFrom: "1",
  levelTo: "5",
  ...overrides,
});

describe("bulk location codes", () => {
  it("generates zone-row-level codes with two-digit numbers", () => {
    const parsed = bulkLocationSchema.parse(input());
    const codes = generateLocationCodes(parsed);
    expect(codes).toHaveLength(50);
    expect(codes[0]).toBe("A-01-01");
    expect(codes[4]).toBe("A-01-05");
    expect(codes[5]).toBe("A-02-01");
    expect(codes.at(-1)).toBe("A-10-05");
    expect(new Set(codes).size).toBe(50);
  });

  it("matches the database code format", () => {
    const codes = generateLocationCodes(
      bulkLocationSchema.parse(
        input({ zone: "zz9", rowTo: "40", levelTo: "50" }),
      ),
    );
    for (const code of codes) expect(code).toMatch(/^[A-Z0-9-]{1,30}$/);
  });

  it("counts without generating", () => {
    expect(
      locationCount({ rowFrom: 1, rowTo: 10, levelFrom: 1, levelTo: 5 }),
    ).toBe(50);
    expect(
      locationCount({ rowFrom: 5, rowTo: 1, levelFrom: 1, levelTo: 5 }),
    ).toBe(0);
  });

  it("rejects bad zones and numbers", () => {
    expect(bulkLocationSchema.safeParse(input({ zone: "" })).success).toBe(
      false,
    );
    expect(bulkLocationSchema.safeParse(input({ zone: "A-B" })).success).toBe(
      false,
    );
    expect(
      bulkLocationSchema.safeParse(input({ zone: "TOOLONGZ" })).success,
    ).toBe(false);
    expect(bulkLocationSchema.safeParse(input({ rowFrom: "0" })).success).toBe(
      false,
    );
    expect(bulkLocationSchema.safeParse(input({ rowTo: "100" })).success).toBe(
      false,
    );
    expect(
      bulkLocationSchema.safeParse(input({ levelFrom: "x" })).success,
    ).toBe(false);
  });

  it("rejects reversed ranges", () => {
    expect(
      bulkLocationSchema.safeParse(input({ rowFrom: "5", rowTo: "2" })).success,
    ).toBe(false);
    expect(
      bulkLocationSchema.safeParse(input({ levelFrom: "5", levelTo: "2" }))
        .success,
    ).toBe(false);
  });

  it("allows exactly 2000 and rejects 2001 or more", () => {
    // 40 rows x 50 levels = 2000
    expect(
      bulkLocationSchema.safeParse(input({ rowTo: "40", levelTo: "50" }))
        .success,
    ).toBe(true);
    // 41 x 50 = 2050
    const tooMany = bulkLocationSchema.safeParse(
      input({ rowTo: "41", levelTo: "50" }),
    );
    expect(tooMany.success).toBe(false);
    expect(MAX_BULK_LOCATIONS).toBe(2000);
  });
});
