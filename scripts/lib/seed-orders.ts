import { randomUUID } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";
import type pg from "pg";

import { call, staffClient } from "./seed-demo";

// Demo orders (Phase 4) for BRAND-DEMO and SHOP-A, in every status, through the real order RPCs as
// the seed staff user: so the ledger, the reservations and the document numbers are real. One order
// is overdue and one has been returned. Recipients are fictional (made-up names, numbers that
// cannot be real). Safe to run again: it does nothing when the first demo order exists.

type Row = Record<string, unknown>;

const RECIPIENTS = [
  {
    name: "คุณสมชาย ตัวอย่าง",
    phone: "081-000-0001",
    address: "99/1 ถนนตัวอย่าง แขวงตัวอย่าง เขตตัวอย่าง กรุงเทพฯ",
    postcode: "10110",
  },
  {
    name: "คุณสมหญิง ทดสอบ",
    phone: "081-000-0002",
    address: "99/2 ซอยทดสอบ ตำบลตัวอย่าง อำเภอเมือง เชียงใหม่",
    postcode: "50000",
  },
  {
    name: "คุณวิชัย สมมติ",
    phone: "081-000-0003",
    address: "99/3 หมู่ 4 ตำบลสมมติ อำเภอตัวอย่าง ขอนแก่น",
    postcode: "40000",
  },
  {
    name: "คุณมาลี จำลอง",
    phone: "081-000-0004",
    address: "99/4 ถนนจำลอง ตำบลตัวอย่าง อำเภอหาดใหญ่ สงขลา",
    postcode: "90110",
  },
  {
    name: "คุณประเสริฐ เดโม",
    phone: "081-000-0005",
    address: "99/5 ซอยเดโม แขวงตัวอย่าง เขตตัวอย่าง กรุงเทพฯ",
    postcode: "10310",
  },
  {
    name: "คุณนภา ทดลอง",
    phone: "081-000-0006",
    address: "99/6 ถนนทดลอง ตำบลตัวอย่าง อำเภอเมือง ระยอง",
    postcode: "21000",
  },
  {
    name: "คุณอนันต์ ตัวอย่าง",
    phone: "081-000-0007",
    address: "99/7 ถนนตัวอย่าง ตำบลตัวอย่าง อำเภอเมือง นครราชสีมา",
    postcode: "30000",
  },
] as const;

export function recipientAt(index: number) {
  return RECIPIENTS[index % RECIPIENTS.length] as (typeof RECIPIENTS)[number];
}

export type Ctx = {
  client: SupabaseClient;
  db: pg.Client;
  warehouseId: string;
  products: Record<string, string>;
};

export async function makeContext(
  db: pg.Client,
  customerCode: string,
): Promise<Ctx & { customerId: string }> {
  const client = await staffClient();
  const customer = (
    await db.query<{ id: string }>(
      "select id from public.customers where code = $1",
      [customerCode],
    )
  ).rows[0];
  const warehouse = (
    await db.query<{ id: string }>(
      "select id from public.warehouses where code = 'WH1'",
    )
  ).rows[0];
  if (!customer || !warehouse)
    throw new Error(`customer ${customerCode} or warehouse WH1 missing`);
  const products: Record<string, string> = {};
  for (const row of (
    await db.query<{ id: string; sku: string }>(
      "select id, sku from public.products where customer_id = $1",
      [customer.id],
    )
  ).rows) {
    products[row.sku] = row.id;
  }
  return {
    client,
    db,
    warehouseId: warehouse.id,
    products,
    customerId: customer.id,
  };
}

export type SeedLine = { sku: string; qty: number; price: number };

export async function createSeedOrder(
  ctx: Ctx & { customerId: string },
  orderNo: string,
  recipientIndex: number,
  lines: SeedLine[],
  note: string | null = null,
): Promise<string> {
  const recipient = recipientAt(recipientIndex);
  const created = await call<Row>(ctx.client, "create_order", {
    p_customer_id: ctx.customerId,
    p_warehouse_id: ctx.warehouseId,
    p_order_no: orderNo,
    p_recipient: recipient,
    p_note: note,
    p_items: lines.map((line) => ({
      product_id: ctx.products[line.sku],
      qty: line.qty,
      unit_price: String(line.price),
    })),
    p_idempotency_key: randomUUID(),
  });
  return String(created.id);
}

// Picks an order's open lines by the FEFO suggestions (the same list the pick screen shows). With
// `limit`, at most that many units in total are picked.
export async function pickOrder(
  ctx: Ctx,
  orderId: string,
  limit = Number.POSITIVE_INFINITY,
): Promise<void> {
  const suggestions = await call<
    {
      order_item_id: string;
      location_id: string;
      lot_id: string | null;
      on_hand: number;
    }[]
  >(ctx.client, "order_pick_suggestions", { p_order_id: orderId });
  const items = (
    await ctx.db.query<{
      id: string;
      product_id: string;
      qty: number;
      picked_qty: number;
    }>(
      "select id, product_id, qty, picked_qty from public.order_items where order_id = $1 order by id",
      [orderId],
    )
  ).rows;
  const serialProducts = new Set(
    (
      await ctx.db.query<{ id: string }>(
        "select id from public.products where track_serial and id = any($1)",
        [items.map((item) => item.product_id)],
      )
    ).rows.map((row) => row.id),
  );
  let budget = limit;
  for (const item of items) {
    let left = item.qty - item.picked_qty;
    for (const suggestion of suggestions.filter(
      (s) => s.order_item_id === item.id,
    )) {
      if (left <= 0 || budget <= 0) break;
      const take = Math.min(left, suggestion.on_hand, budget);
      const serials = serialProducts.has(item.product_id)
        ? (
            await ctx.db.query<{ serial_no: string }>(
              `select serial_no from public.serials
                where product_id = $1 and location_id = $2 and lot_id is not distinct from $3::uuid
                  and status = 'in_stock' order by serial_no limit $4`,
              [
                item.product_id,
                suggestion.location_id,
                suggestion.lot_id,
                take,
              ],
            )
          ).rows.map((row) => row.serial_no)
        : undefined;
      await call(ctx.client, "pick_item", {
        p_order_item_id: item.id,
        p_location_id: suggestion.location_id,
        p_lot_id: suggestion.lot_id,
        p_qty: take,
        p_idempotency_key: randomUUID(),
        p_serials: serials,
      });
      left -= take;
      budget -= take;
    }
  }
}

export async function packOrder(ctx: Ctx, orderId: string): Promise<void> {
  await call(ctx.client, "mark_packed", {
    p_order_id: orderId,
    p_idempotency_key: randomUUID(),
  });
}

export async function shipOrder(
  ctx: Ctx,
  orderId: string,
  carrier: string,
  trackingNo: string,
): Promise<void> {
  await call(ctx.client, "mark_shipped", {
    p_order_id: orderId,
    p_carrier: carrier,
    p_carrier_other: null,
    p_carrier_tracking_no: trackingNo,
    p_idempotency_key: randomUUID(),
  });
}

async function makeOverdue(db: pg.Client, orderId: string): Promise<void> {
  // The deadline moves back a day, as if the order had waited since yesterday afternoon.
  await db.query(
    "update public.orders set sla_due_at = now() - interval '20 hours', created_at = now() - interval '2 days' where id = $1",
    [orderId],
  );
}

async function seedShopAStock(
  ctx: Ctx & { customerId: string },
): Promise<void> {
  // A closed receipt means the stock is in; an open one is left over from an interrupted run and
  // is finished instead of starting another.
  const have = await ctx.db.query<{ id: string; status: string }>(
    "select id, status from public.inbound_receipts where customer_id = $1 and supplier_invoice_no = 'INV-DEMO-A-0001'",
    [ctx.customerId],
  );
  if (have.rows[0]?.status === "closed") return;
  const locations: Record<string, string> = {};
  for (const row of (
    await ctx.db.query<{ id: string; code: string }>(
      "select id, code from public.locations where warehouse_id = $1",
      [ctx.warehouseId],
    )
  ).rows) {
    locations[row.code] = row.id;
  }
  const serialProducts = new Set(
    (
      await ctx.db.query<{ sku: string }>(
        "select sku from public.products where customer_id = $1 and track_serial",
        [ctx.customerId],
      )
    ).rows.map((row) => row.sku),
  );
  const receipt: Row = have.rows[0]
    ? { id: have.rows[0].id }
    : await call<Row>(ctx.client, "create_inbound_receipt", {
        p_customer_id: ctx.customerId,
        p_warehouse_id: ctx.warehouseId,
        p_supplier_invoice_no: "INV-DEMO-A-0001",
        p_activity_ref: "สต็อกตั้งต้นร้านตัวอย่าง เอ",
        p_received_date: null,
        p_note: null,
        p_idempotency_key: randomUUID(),
      });
  const lines: { sku: string; qty: number; location: string; lot?: string }[] =
    [
      { sku: "A-001", qty: 40, location: "A-01-01" },
      { sku: "A-002", qty: 40, location: "A-01-02" },
      { sku: "A-005", qty: 30, location: "A-01-03" },
      { sku: "A-003", qty: 20, location: "A-02-01", lot: "A3-2026-01" },
      { sku: "A-004", qty: 20, location: "A-02-02", lot: "A4-LOT-1" },
    ];
  for (const line of lines) {
    await call(ctx.client, "receive_stock", {
      p_receipt_id: receipt.id,
      p_product_id: ctx.products[line.sku],
      p_location_id: locations[line.location],
      p_qty: line.qty,
      p_uom: null,
      p_lot_no: line.lot ?? null,
      p_expiry_date: line.sku === "A-003" ? "2027-06-30" : null,
      p_note: null,
      p_idempotency_key: randomUUID(),
      // Serial products get system serials (S-...); the others ignore the flag.
      p_generate_serials: serialProducts.has(line.sku),
    });
  }
  await call(ctx.client, "close_inbound_receipt", {
    p_receipt_id: receipt.id,
    p_discrepancy_note: null,
    p_idempotency_key: randomUUID(),
  });
}

export async function seedDemoOrders(db: pg.Client): Promise<boolean> {
  // ---- BRAND-DEMO ------------------------------------------------------------------------------
  const brand = await makeContext(db, "BRAND-DEMO");
  const brandDone =
    ((
      await db.query(
        "select 1 from public.orders where customer_id = $1 and order_no = 'BD-ORD-0001'",
        [brand.customerId],
      )
    ).rowCount ?? 0) > 0;
  const shopDone =
    ((
      await db.query(
        "select 1 from public.orders o join public.customers c on c.id = o.customer_id where c.code = 'SHOP-A' and o.order_no = 'SA-ORD-0001'",
      )
    ).rowCount ?? 0) > 0;
  if (brandDone && shopDone) return false;
  if (!brandDone) await seedBrandOrders(brand, db);
  if (!shopDone) await seedShopOrders(db);
  return true;
}

async function seedBrandOrders(
  brand: Ctx & { customerId: string },
  db: pg.Client,
): Promise<void> {
  // 1. waiting to be picked
  await createSeedOrder(brand, "BD-ORD-0001", 0, [
    { sku: "90010001", qty: 6, price: 35 },
    { sku: "90020001", qty: 12, price: 15 },
  ]);
  // 2. being picked (part of it)
  const picking = await createSeedOrder(brand, "BD-ORD-0002", 1, [
    { sku: "90030001", qty: 24, price: 55 },
    { sku: "90010002", qty: 4, price: 95 },
  ]);
  await pickOrder(brand, picking, 10);
  // 3. packed, waiting for the carrier
  const packed = await createSeedOrder(brand, "BD-ORD-0003", 2, [
    { sku: "90020002", qty: 10, price: 16 },
  ]);
  await pickOrder(brand, packed);
  await packOrder(brand, packed);
  // 4. shipped
  const shipped = await createSeedOrder(brand, "BD-ORD-0004", 3, [
    { sku: "90010001", qty: 12, price: 35 },
  ]);
  await pickOrder(brand, shipped);
  await packOrder(brand, shipped);
  await shipOrder(brand, shipped, "FLASH", "TH2026100401");
  // 5. shipped, then sent back: one good unit and one damaged unit
  const returned = await createSeedOrder(brand, "BD-ORD-0005", 4, [
    { sku: "90030001", qty: 6, price: 55 },
  ]);
  await pickOrder(brand, returned);
  await packOrder(brand, returned);
  await shipOrder(brand, returned, "KERRY", "KEX2026100502");
  const lot = (
    await db.query<{ lot_id: string }>(
      `select op.lot_id from public.order_picks op join public.order_items oi on oi.id = op.order_item_id
        where oi.order_id = $1 and not op.reversed limit 1`,
      [returned],
    )
  ).rows[0];
  await call(brand.client, "receive_return", {
    p_customer_id: brand.customerId,
    p_warehouse_id: brand.warehouseId,
    p_order_id: returned,
    p_reason: "damaged_in_transit",
    p_carrier_tracking_no: "KEX2026100502",
    p_note: "กล่องบุบ ตีกลับจากขนส่ง",
    p_items: [
      {
        product_id: brand.products["90030001"],
        qty: 1,
        condition: "good",
        lot_id: lot?.lot_id,
      },
      {
        product_id: brand.products["90030001"],
        qty: 1,
        condition: "damaged",
        lot_id: lot?.lot_id,
      },
    ],
    p_idempotency_key: randomUUID(),
  });
  // 6. cancelled after picking
  const cancelled = await createSeedOrder(brand, "BD-ORD-0006", 5, [
    { sku: "90040001", qty: 2, price: 240 },
  ]);
  await pickOrder(brand, cancelled);
  await call(brand.client, "cancel_order", {
    p_order_id: cancelled,
    p_reason: "ผู้ซื้อขอยกเลิกก่อนส่ง",
    p_idempotency_key: randomUUID(),
  });
  // 7. overdue: still waiting although its deadline passed
  const overdue = await createSeedOrder(brand, "BD-ORD-0007", 6, [
    { sku: "90010002", qty: 2, price: 95 },
  ]);
  await makeOverdue(db, overdue);
}

async function seedShopOrders(db: pg.Client): Promise<void> {
  const shop = await makeContext(db, "SHOP-A");
  await seedShopAStock(shop);
  await createSeedOrder(shop, "SA-ORD-0001", 1, [
    { sku: "A-001", qty: 2, price: 120 },
    { sku: "A-002", qty: 1, price: 250 },
  ]);
  const shopPicking = await createSeedOrder(shop, "SA-ORD-0002", 2, [
    { sku: "A-005", qty: 4, price: 45 },
  ]);
  await pickOrder(shop, shopPicking, 2);
  const shopPacked = await createSeedOrder(shop, "SA-ORD-0003", 3, [
    { sku: "A-002", qty: 2, price: 250 },
  ]);
  await pickOrder(shop, shopPacked);
  await packOrder(shop, shopPacked);
  const shopShipped = await createSeedOrder(shop, "SA-ORD-0004", 4, [
    { sku: "A-001", qty: 3, price: 120 },
  ]);
  await pickOrder(shop, shopShipped);
  await packOrder(shop, shopShipped);
  await shipOrder(shop, shopShipped, "JT", "JT2026100401");
  const shopCancelled = await createSeedOrder(shop, "SA-ORD-0005", 0, [
    { sku: "A-005", qty: 1, price: 45 },
  ]);
  await call(shop.client, "cancel_order", {
    p_order_id: shopCancelled,
    p_reason: "สั่งซ้ำ ยกเลิกออเดอร์ที่ซ้ำ",
    p_idempotency_key: randomUUID(),
  });
}

// A fresh order waiting to be picked, for the live part of the demo (demo:prepare). Returns the
// order number, its id and its QR code.
export async function createFreshDemoOrder(
  db: pg.Client,
  suffix: string,
): Promise<{ orderNo: string; id: string; qrCode: string }> {
  const brand = await makeContext(db, "BRAND-DEMO");
  const orderNo = `DEMO-${suffix}`;
  const id = await createSeedOrder(
    brand,
    orderNo,
    Date.now() % 7,
    [
      { sku: "90010001", qty: 3, price: 35 },
      { sku: "90020002", qty: 6, price: 16 },
    ],
    "ออเดอร์สำหรับหยิบสดในเดโม",
  );
  const qr = (
    await db.query<{ qr_code: string }>(
      "select qr_code from public.orders where id = $1",
      [id],
    )
  ).rows[0]?.qr_code;
  return { orderNo, id, qrCode: qr ?? "" };
}
