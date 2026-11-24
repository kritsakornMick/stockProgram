import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Database } from "@/types/database";

// The photo links of a page of products: one query for the keys, one signature per photo, and a
// product without a photo (or with a bad key) is simply absent from the result.

const r2 = vi.hoisted(() => ({ enabled: true, failFor: "" }));
vi.mock("@/lib/r2", () => ({
  photosEnabled: () => r2.enabled,
  presignImage: (key: string) => {
    if (key === r2.failFor) return Promise.reject(new Error("sign failed"));
    return Promise.resolve(`https://r2.example/${key}?sig=1`);
  },
}));

import {
  loadProductImageUrls,
  loadProductImageUrlsBySku,
  signImageKeys,
} from "@/features/products/images";
import { loadPortalData } from "@/features/portal/queries";

const P1 = "0b7c3b5e-6d0e-4f43-9d5e-1f4a8c2e7a10";
const P2 = "5a1d9e2c-7b34-4c8f-a0e6-2b9c4d1f3e55";
const FILE = "7f3c1a52-9b64-4c7d-8e21-3d5a6b7c8d90";
const KEY1 = `products/${P1}/${FILE}.webp`;

type Call = {
  table: string;
  columns: string;
  column: string;
  values: string[];
};

function clientReturning(
  rows: Record<string, unknown>[] | null,
  error: { message: string } | null,
  calls: Call[],
): SupabaseClient<Database> {
  return {
    from: (table: string) => ({
      select: (columns: string) => ({
        in: (column: string, values: string[]) => {
          calls.push({ table, columns, column, values });
          return { not: () => Promise.resolve({ data: rows, error }) };
        },
      }),
    }),
  } as unknown as SupabaseClient<Database>;
}

beforeEach(() => {
  r2.enabled = true;
  r2.failFor = "";
});

describe("signImageKeys", () => {
  it("links the rows with a valid key and leaves out the others", async () => {
    const urls = await signImageKeys([
      { ref: "a", image_key: KEY1 },
      { ref: "b", image_key: null },
      { ref: "c", image_key: "bad/key.png" },
    ]);
    expect([...urls.keys()]).toEqual(["a"]);
    expect(urls.get("a")).toBe(`https://r2.example/${KEY1}?sig=1`);
  });

  it("leaves out a row whose signature fails and still links the rest", async () => {
    r2.failFor = KEY1;
    const key2 = `products/${P2}/${FILE}.jpg`;
    const urls = await signImageKeys([
      { ref: "a", image_key: KEY1 },
      { ref: "b", image_key: key2 },
    ]);
    expect([...urls.keys()]).toEqual(["b"]);
  });
});

describe("loadProductImageUrls", () => {
  it("asks once for the whole page, by product id", async () => {
    const calls: Call[] = [];
    const client = clientReturning([{ id: P1, image_key: KEY1 }], null, calls);
    const urls = await loadProductImageUrls(client, [P1, P2, P1]);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      table: "products",
      columns: "id, image_key",
      column: "id",
      values: [P1, P2],
    });
    expect([...urls.keys()]).toEqual([P1]);
  });

  it("returns nothing, and asks nothing, when R2 is not set up", async () => {
    r2.enabled = false;
    const calls: Call[] = [];
    const urls = await loadProductImageUrls(clientReturning([], null, calls), [
      P1,
    ]);
    expect(urls.size).toBe(0);
    expect(calls).toHaveLength(0);
  });

  it("returns nothing for an empty list and when the query fails", async () => {
    const calls: Call[] = [];
    expect(
      (await loadProductImageUrls(clientReturning([], null, calls), [])).size,
    ).toBe(0);
    expect(calls).toHaveLength(0);
    const failing = clientReturning(null, { message: "boom" }, calls);
    expect((await loadProductImageUrls(failing, [P1])).size).toBe(0);
  });
});

describe("loadProductImageUrlsBySku", () => {
  it("asks once for the whole list, by SKU, and keys the links by SKU", async () => {
    const calls: Call[] = [];
    const client = clientReturning(
      [{ sku: "SKU-1", image_key: KEY1 }],
      null,
      calls,
    );
    const urls = await loadProductImageUrlsBySku(client, [
      "SKU-1",
      "SKU-2",
      "SKU-1",
    ]);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      columns: "sku, image_key",
      column: "sku",
      values: ["SKU-1", "SKU-2"],
    });
    expect(urls.get("SKU-1")).toContain(KEY1);
    expect(urls.has("SKU-2")).toBe(false);
  });

  it("returns nothing when R2 is not set up", async () => {
    r2.enabled = false;
    const calls: Call[] = [];
    const urls = await loadProductImageUrlsBySku(
      clientReturning([], null, calls),
      ["SKU-1"],
    );
    expect(urls.size).toBe(0);
    expect(calls).toHaveLength(0);
  });
});

describe("the portal stock list", () => {
  function portalClient(): SupabaseClient<Database> {
    const kpi = {
      total_ea_on_hand: 1,
      skus_with_stock: 2,
      lots_near_bbd: 0,
      expired_lots: 0,
      received_week_ea: 0,
      issued_week_ea: 0,
      open_documents: 0,
      orders_in_progress: 0,
      shipped_week: 0,
    };
    const stock = (code: string) => ({
      material_code: code,
      material_description: `Product ${code}`,
      lot_no: null,
      bbd: null,
      days_left: null,
      qty_ea: 5,
      qty_damaged_ea: 0,
      pack_display: "5 EA",
    });
    const photos = clientReturning(
      [{ sku: "SKU-1", image_key: KEY1 }],
      null,
      [],
    ) as unknown as { from: unknown };
    return {
      rpc: (name: string) =>
        Promise.resolve({
          data:
            name === "portal_kpis" ? [kpi] : [stock("SKU-1"), stock("SKU-2")],
          error: null,
        }),
      from: photos.from,
    } as unknown as SupabaseClient<Database>;
  }

  it("gives each row the photo of its own SKU, or null when it has none", async () => {
    const loaded = await loadPortalData(portalClient(), {
      tab: "stock",
      q: "",
      from: "2026-10-01",
      to: "2026-10-08",
    });
    if (!loaded.ok) throw new Error("expected data");
    expect(loaded.data.stock.map((row) => row.imageUrl)).toEqual([
      `https://r2.example/${KEY1}?sig=1`,
      null,
    ]);
  });

  it("shows placeholders only (null links) when R2 is not set up", async () => {
    r2.enabled = false;
    const loaded = await loadPortalData(portalClient(), {
      tab: "stock",
      q: "",
      from: "2026-10-01",
      to: "2026-10-08",
    });
    if (!loaded.ok) throw new Error("expected data");
    expect(loaded.data.stock.map((row) => row.imageUrl)).toEqual([null, null]);
  });
});
