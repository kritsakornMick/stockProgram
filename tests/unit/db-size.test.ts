import { describe, expect, it } from "vitest";

import { DB_LIMIT_BYTES, describeDbSize, formatMegabytes } from "@/lib/db-size";

const MB = 1024 * 1024;

describe("describeDbSize", () => {
  it("is ok below 70 percent", () => {
    const reading = describeDbSize(100 * MB);
    expect(reading.percent).toBe(20);
    expect(reading.level).toBe("ok");
  });

  it("warns from exactly 70 percent", () => {
    expect(describeDbSize(0.7 * DB_LIMIT_BYTES - 1).level).toBe("ok");
    expect(describeDbSize(0.7 * DB_LIMIT_BYTES).level).toBe("warning");
    expect(describeDbSize(0.7 * DB_LIMIT_BYTES).percent).toBe(70);
  });

  it("is danger from 90 percent and can pass 100", () => {
    expect(describeDbSize(0.9 * DB_LIMIT_BYTES).level).toBe("danger");
    expect(describeDbSize(600 * MB).percent).toBe(120);
  });

  it("never goes below zero", () => {
    expect(describeDbSize(-5).percent).toBe(0);
  });
});

describe("formatMegabytes", () => {
  it("shows one decimal", () => {
    expect(formatMegabytes(5 * MB + MB / 4)).toBe("5.3 MB");
  });
});
