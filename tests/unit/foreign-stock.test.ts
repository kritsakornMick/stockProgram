import { describe, expect, it, vi } from "vitest";

import {
  assertNoForeignStock,
  findForeignStock,
  type Queryable,
} from "../../scripts/lib/foreign-stock";

function fakeDb(rows: Record<string, unknown>[]): Queryable {
  return { query: vi.fn().mockResolvedValue({ rows }) };
}

describe("test clean-up safety check", () => {
  it("returns the products that are not test products", async () => {
    const db = fakeDb([{ found: "90010001 in E2E-A" }]);
    await expect(findForeignStock(db, "select 1", "select 2")).resolves.toEqual(
      ["90010001 in E2E-A"],
    );
  });

  it("passes when only test products are in the test warehouses", async () => {
    await expect(
      assertNoForeignStock(fakeDb([]), "select 1", "select 2"),
    ).resolves.toBeUndefined();
  });

  it("raises an error instead of letting the clean-up delete real history", async () => {
    const db = fakeDb([{ found: "90010001 in E2E-A" }]);
    await expect(
      assertNoForeignStock(db, "select 1", "select 2"),
    ).rejects.toThrow(/not test products.*90010001 in E2E-A/);
  });

  it("passes the SQL fragments and values to the query", async () => {
    const db = fakeDb([]);
    await findForeignStock(db, "select id from w", "select id from p", ["x"]);
    const call = vi.mocked(db.query).mock.calls[0];
    expect(call?.[0]).toContain("select id from w");
    expect(call?.[0]).toContain("select id from p");
    expect(call?.[1]).toEqual(["x"]);
  });
});
