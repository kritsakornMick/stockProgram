import { describe, expect, it } from "vitest";

import { changedKeys, describeValue, diffAudit } from "@/lib/audit-diff";

describe("describeValue", () => {
  it("shows null and missing as no value, text as it is, other values as JSON", () => {
    expect(describeValue(null)).toBeNull();
    expect(describeValue(undefined)).toBeNull();
    expect(describeValue("สวัสดี")).toBe("สวัสดี");
    expect(describeValue(12)).toBe("12");
    expect(describeValue(true)).toBe("true");
    expect(describeValue({ a: [1, 2] })).toBe('{"a":[1,2]}');
  });

  it("cuts long values", () => {
    const text = describeValue("x".repeat(500));
    expect(text).toHaveLength(201);
    expect(text?.endsWith("…")).toBe(true);
  });
});

describe("diffAudit", () => {
  it("marks the keys that changed in an update and lists every key", () => {
    const entries = diffAudit(
      { id: "1", name: "A", qty: 5, note: null },
      { id: "1", name: "B", qty: 5, note: "x" },
    );
    expect(entries.map((entry) => entry.key)).toEqual([
      "id",
      "name",
      "note",
      "qty",
    ]);
    expect(entries.filter((entry) => entry.changed).map((e) => e.key)).toEqual([
      "name",
      "note",
    ]);
    const name = entries.find((entry) => entry.key === "name");
    expect(name).toMatchObject({ before: "A", after: "B", changed: true });
    const note = entries.find((entry) => entry.key === "note");
    expect(note).toMatchObject({ before: null, after: "x", changed: true });
  });

  it("compares nested values by content", () => {
    expect(
      changedKeys({ scope: { type: "all" } }, { scope: { type: "all" } }),
    ).toEqual([]);
    expect(
      changedKeys({ scope: { type: "all" } }, { scope: { type: "products" } }),
    ).toEqual(["scope"]);
  });

  it("treats an insert as all keys new and a delete as all keys old", () => {
    const insert = diffAudit(null, { a: 1, b: 2 });
    expect(insert.every((entry) => entry.changed)).toBe(true);
    expect(insert.map((entry) => [entry.before, entry.after])).toEqual([
      [null, "1"],
      [null, "2"],
    ]);
    const remove = diffAudit({ a: 1 }, null);
    expect(remove).toEqual([
      { key: "a", before: "1", after: null, changed: true },
    ]);
  });

  it("handles an export row (parameters only) and non-object input", () => {
    expect(diffAudit(null, { from: "2026-10-01", rows: 12 })).toHaveLength(2);
    expect(diffAudit(null, null)).toEqual([]);
    expect(diffAudit("x", [1, 2])).toEqual([]);
  });

  it("a key that exists only on one side of an update counts as changed", () => {
    const entries = diffAudit({ a: 1 }, { a: 1, b: 2 });
    expect(entries.find((entry) => entry.key === "b")).toMatchObject({
      before: null,
      after: "2",
      changed: true,
    });
    expect(entries.find((entry) => entry.key === "a")?.changed).toBe(false);
  });
});
