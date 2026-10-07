import { connectDb } from "../../scripts/lib/db";

// Fixtures for the stock E2E tests: two merchants, a warehouse with two storage locations, and
// products with known codes. Everything is named E2E-... so the global teardown removes it.

export type StockFixture = {
  customerA: { id: string; code: string };
  customerB: { id: string; code: string };
  warehouse: { id: string; code: string };
  receiving: { id: string; qr: string; code: string };
  s1: { id: string; qr: string; code: string };
  s2: { id: string; qr: string; code: string };
  p1: { id: string; sku: string; qr: string; name: string };
  p2: { id: string; sku: string; qr: string; name: string };
  pb: { id: string; sku: string; qr: string };
  p3: { id: string; sku: string; qr: string };
};

export async function createStockFixture(tag: string): Promise<StockFixture> {
  const db = await connectDb();
  try {
    const short = tag.toUpperCase();
    const one = async <T>(text: string, values: unknown[]): Promise<T> => {
      const result = await db.query(text, values);
      return result.rows[0] as T;
    };

    const customerA = await one<{ id: string }>(
      "insert into public.customers (code, name) values ($1, $2) returning id",
      [`E2E-A-${short}`, "ร้านทดสอบ A (E2E)"],
    );
    const customerB = await one<{ id: string }>(
      "insert into public.customers (code, name) values ($1, $2) returning id",
      [`E2E-B-${short}`, "ร้านทดสอบ B (E2E)"],
    );
    const warehouse = await one<{ id: string }>(
      "insert into public.warehouses (code, name) values ($1, $2) returning id",
      [`E2E-WH-${short}`, "คลังทดสอบ (E2E)"],
    );
    const receiving = await one<{ id: string; qr_code: string; code: string }>(
      "select id, qr_code, code from public.locations where warehouse_id = $1 and kind = 'receiving'",
      [warehouse.id],
    );
    const s1 = await one<{ id: string; qr_code: string }>(
      "insert into public.locations (warehouse_id, code) values ($1, 'S1') returning id, qr_code",
      [warehouse.id],
    );
    const s2 = await one<{ id: string; qr_code: string }>(
      "insert into public.locations (warehouse_id, code) values ($1, 'S2') returning id, qr_code",
      [warehouse.id],
    );

    const sku1 = `E2E-P1-${short}`;
    const sku2 = `E2E-P2-${short}`;
    const skuB = `E2E-PB-${short}`;
    const p1 = await one<{ id: string; qr_code: string }>(
      `insert into public.products (customer_id, sku, name, track_lots, track_expiry, track_serial)
       values ($1, $2, 'อาหารแมวทดสอบ (E2E)', false, false, false) returning id, qr_code`,
      [customerA.id, sku1],
    );
    const p2 = await one<{ id: string; qr_code: string }>(
      `insert into public.products (customer_id, sku, name, track_lots, track_expiry, track_serial)
       values ($1, $2, 'ขนมแมวทดสอบ (E2E)', true, true, false) returning id, qr_code`,
      [customerA.id, sku2],
    );
    const pb = await one<{ id: string; qr_code: string }>(
      `insert into public.products (customer_id, sku, name, track_lots, track_expiry, track_serial)
       values ($1, $2, 'สินค้าร้าน B (E2E)', false, false, false) returning id, qr_code`,
      [customerB.id, skuB],
    );
    const sku3 = `E2E-P3-${short}`;
    const p3 = await one<{ id: string; qr_code: string }>(
      `insert into public.products (customer_id, sku, name, track_lots, track_expiry, track_serial)
       values ($1, $2, 'เครื่องทดสอบ Serial (E2E)', false, false, true) returning id, qr_code`,
      [customerA.id, sku3],
    );
    await db.query(
      "insert into public.product_uoms (product_id, uom, label, qty_per_unit) values ($1, 'CS', 'ลัง', 24)",
      [p1.id],
    );

    return {
      customerA: { id: customerA.id, code: `E2E-A-${short}` },
      customerB: { id: customerB.id, code: `E2E-B-${short}` },
      warehouse: { id: warehouse.id, code: `E2E-WH-${short}` },
      receiving: {
        id: receiving.id,
        qr: receiving.qr_code,
        code: receiving.code,
      },
      s1: { id: s1.id, qr: s1.qr_code, code: "S1" },
      s2: { id: s2.id, qr: s2.qr_code, code: "S2" },
      p1: { id: p1.id, sku: sku1, qr: p1.qr_code, name: "อาหารแมวทดสอบ (E2E)" },
      p2: { id: p2.id, sku: sku2, qr: p2.qr_code, name: "ขนมแมวทดสอบ (E2E)" },
      pb: { id: pb.id, sku: skuB, qr: pb.qr_code },
      p3: { id: p3.id, sku: sku3, qr: p3.qr_code },
    };
  } finally {
    await db.end();
  }
}
