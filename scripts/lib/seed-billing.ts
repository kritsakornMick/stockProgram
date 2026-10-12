import { randomUUID } from "node:crypto";

import type pg from "pg";

import { adminClient, call } from "./seed-demo";
import {
  createSeedOrder,
  makeContext,
  packOrder,
  pickOrder,
  shipOrder,
} from "./seed-orders";

// Demo data for the Phase 5 parts of the demo (docs/DEMO.md item 8). All of it is fictional and all
// of it goes through the real RPCs as the seed staff user, so the ledger, the reservations, the
// document numbers and the audit trail are real. Only the TIME of the rows is moved afterwards (the
// ledger is immutable by trigger, so the move runs with triggers off for that one transaction, on
// the dev database only), so that "last month" has activity to bill.
//
//  * seedBillingHistory: last month, six shipped orders, one goods issue, one return and the receipt
//    that brought the goods in, all dated last month. The stock ends where it started (the receipt
//    is exactly what left), so no stock figure of the demo changes.
//  * seedAgedStock: three products whose only movement is old (45, 75 and 120 days ago), for the
//    aging report.
//  * prepareDemoCount: cancels the demo counts of earlier rehearsals and opens a fresh one.

type Row = Record<string, unknown>;

const HISTORY_ORDERS = [
  {
    day: 5,
    lines: [
      { sku: "90010001", qty: 3 },
      { sku: "90020002", qty: 6 },
    ],
  },
  { day: 8, lines: [{ sku: "90010001", qty: 2 }] },
  {
    day: 12,
    lines: [
      { sku: "90010001", qty: 4 },
      { sku: "90020002", qty: 2 },
    ],
  },
  { day: 15, lines: [{ sku: "90020002", qty: 5 }] },
  {
    day: 19,
    lines: [
      { sku: "90010001", qty: 1 },
      { sku: "90020002", qty: 1 },
    ],
  },
  { day: 23, lines: [{ sku: "90010001", qty: 6 }] },
] as const;
const HISTORY_ISSUE = {
  day: 21,
  lines: [
    { sku: "90010001", qty: 4 },
    { sku: "90020002", qty: 2 },
  ],
};
const HISTORY_RETURN = { day: 25, sku: "90010001", qty: 2 };
const HISTORY_RECEIPT_DAY = 3;

function bangkokNow(): Date {
  return new Date(Date.now() + 7 * 3_600_000);
}

// "2026-09" and the number of days of the month before the current Bangkok month.
function lastMonth(): { key: string; compact: string; days: number } {
  const now = bangkokNow();
  let year = now.getUTCFullYear();
  let month = now.getUTCMonth();
  if (month === 0) {
    year -= 1;
    month = 12;
  }
  const key = `${year}-${String(month).padStart(2, "0")}`;
  return {
    key,
    compact: key.replace("-", ""),
    days: new Date(Date.UTC(year, month, 0)).getUTCDate(),
  };
}

function momentIn(month: string, day: number, hour: number): string {
  return `${month}-${String(day).padStart(2, "0")}T${String(hour).padStart(2, "0")}:00:00+07:00`;
}

async function stockSpot(
  db: pg.Client,
  productId: string,
): Promise<{
  locationId: string;
  lotNo: string | null;
  expiry: string | null;
}> {
  const row = (
    await db.query<{
      location_id: string;
      lot_no: string | null;
      expiry: string | null;
    }>(
      `select sl.location_id, l.lot_no, to_char(l.expiry_date, 'YYYY-MM-DD') as expiry
         from public.stock_levels sl
         join public.locations loc on loc.id = sl.location_id
         left join public.lots l on l.id = sl.lot_id
        where sl.product_id = $1 and sl.on_hand > 0 and loc.kind = 'storage'
        order by sl.on_hand desc limit 1`,
      [productId],
    )
  ).rows[0];
  if (!row) throw new Error("no stock found for a demo product");
  return { locationId: row.location_id, lotNo: row.lot_no, expiry: row.expiry };
}

// Each step first looks for what it would create (by a marker in the document numbers), so a run
// that stopped half way can simply be run again and finishes the job. The dating of the rows to
// last month is done at the end and can be repeated.
export async function seedBillingHistory(
  db: pg.Client,
): Promise<{ month: string; created: boolean }> {
  const month = lastMonth();
  const ctx = await makeContext(db, "BRAND-DEMO");
  const marker = `DEMO-HIST-${month.compact}`;
  const receiptInvoice = `INV-DEMO-HIST-${month.compact}`;
  const issueDoc = `DEMO-HIST-DO-${month.compact}`;
  const returnNote = `ลูกค้าส่งคืนตัวอย่าง ${marker}`;

  const done = await db.query(
    `select 1 from public.orders o
      where o.customer_id = $1 and o.order_no = $2
        and o.shipped_at < date_trunc('month', now() at time zone 'Asia/Bangkok') limit 1`,
    [ctx.customerId, `${marker}-${HISTORY_ORDERS.length}`],
  );
  if ((done.rowCount ?? 0) > 0) return { month: month.key, created: false };

  const one = async (text: string, values: unknown[]): Promise<string | null> =>
    (await db.query<{ id: string }>(text, values)).rows[0]?.id ?? null;

  // Units of each product that leave in the month, so the receipt can bring exactly that many.
  const out: Record<string, number> = {};
  for (const order of HISTORY_ORDERS) {
    for (const line of order.lines) {
      out[line.sku] = (out[line.sku] ?? 0) + line.qty;
    }
  }
  for (const line of HISTORY_ISSUE.lines) {
    out[line.sku] = (out[line.sku] ?? 0) + line.qty;
  }
  out[HISTORY_RETURN.sku] = (out[HISTORY_RETURN.sku] ?? 0) - HISTORY_RETURN.qty;

  // 1. the receipt
  let receiptId = await one(
    "select id from public.inbound_receipts where customer_id = $1 and supplier_invoice_no = $2",
    [ctx.customerId, receiptInvoice],
  );
  if (!receiptId) {
    const receipt = await call<Row>(ctx.client, "create_inbound_receipt", {
      p_customer_id: ctx.customerId,
      p_warehouse_id: ctx.warehouseId,
      p_supplier_invoice_no: receiptInvoice,
      p_activity_ref: "ประวัติตัวอย่างเดือนที่แล้ว",
      p_received_date: `${month.key}-${String(HISTORY_RECEIPT_DAY).padStart(2, "0")}`,
      p_note: "ข้อมูลตัวอย่างสำหรับสาธิตใบแจ้งค่าบริการ",
      p_idempotency_key: randomUUID(),
    });
    receiptId = String(receipt.id);
    for (const [sku, qty] of Object.entries(out)) {
      const productId = ctx.products[sku] as string;
      const spot = await stockSpot(db, productId);
      await call(ctx.client, "receive_stock", {
        p_receipt_id: receiptId,
        p_product_id: productId,
        p_location_id: spot.locationId,
        p_qty: qty,
        p_uom: null,
        p_lot_no: spot.lotNo,
        p_expiry_date: spot.expiry,
        p_note: null,
        p_idempotency_key: randomUUID(),
      });
    }
    await call(ctx.client, "close_inbound_receipt", {
      p_receipt_id: receiptId,
      p_discrepancy_note: null,
      p_idempotency_key: randomUUID(),
    });
  }

  // 2. the orders
  const orderIds: string[] = [];
  for (const [index, order] of HISTORY_ORDERS.entries()) {
    const orderNo = `${marker}-${index + 1}`;
    let id = await one(
      "select id from public.orders where customer_id = $1 and order_no = $2",
      [ctx.customerId, orderNo],
    );
    if (!id) {
      id = await createSeedOrder(
        ctx,
        orderNo,
        index,
        order.lines.map((line) => ({
          sku: line.sku,
          qty: line.qty,
          price: line.sku === "90010001" ? 35 : 16,
        })),
        "ออเดอร์ตัวอย่างเดือนที่แล้ว",
      );
      await pickOrder(ctx, id);
      await packOrder(ctx, id);
      await shipOrder(
        ctx,
        id,
        "FLASH",
        `TH${marker.slice(-6)}${String(index + 1).padStart(3, "0")}`,
      );
    }
    orderIds.push(id);
  }

  // 3. the goods issue
  let issueId = await one(
    "select id from public.outbound_issues where customer_id = $1 and delivery_doc_no = $2",
    [ctx.customerId, issueDoc],
  );
  if (!issueId) {
    const issue = await call<Row>(ctx.client, "create_outbound_issue", {
      p_customer_id: ctx.customerId,
      p_warehouse_id: ctx.warehouseId,
      p_delivery_doc_no: null,
      p_activity_ref: "งานอีเวนต์ตัวอย่าง",
      p_ship_to: "บูธอีเวนต์ตัวอย่าง",
      p_delivered_date: null,
      p_note: null,
      p_idempotency_key: randomUUID(),
    });
    issueId = String(issue.id);
    for (const line of HISTORY_ISSUE.lines) {
      await call(ctx.client, "issue_stock", {
        p_issue_id: issueId,
        p_product_id: ctx.products[line.sku],
        p_qty: line.qty,
        p_uom: null,
        p_allocations: null,
        p_override_reason: null,
        p_idempotency_key: randomUUID(),
      });
    }
    await call(ctx.client, "close_outbound_issue", {
      p_issue_id: issueId,
      p_delivered_date: `${month.key}-${String(HISTORY_ISSUE.day).padStart(2, "0")}`,
      p_delivery_doc_no: issueDoc,
      p_idempotency_key: randomUUID(),
    });
  }

  // 4. the return of two units of the first order (to the lot they were picked from)
  let returnId = await one(
    "select id from public.returns where customer_id = $1 and note = $2",
    [ctx.customerId, returnNote],
  );
  if (!returnId) {
    const picked = (
      await db.query<{ lot_id: string | null }>(
        `select op.lot_id from public.order_picks op
           join public.order_items oi on oi.id = op.order_item_id
          where oi.order_id = $1 and oi.product_id = $2 and not op.reversed limit 1`,
        [orderIds[0], ctx.products[HISTORY_RETURN.sku]],
      )
    ).rows[0];
    const returned = await call<Row>(ctx.client, "receive_return", {
      p_customer_id: ctx.customerId,
      p_warehouse_id: ctx.warehouseId,
      p_order_id: orderIds[0],
      p_reason: "customer_return",
      p_carrier_tracking_no: null,
      p_note: returnNote,
      p_items: [
        {
          product_id: ctx.products[HISTORY_RETURN.sku],
          lot_id: picked?.lot_id ?? null,
          qty: HISTORY_RETURN.qty,
          condition: "good",
        },
      ],
      p_idempotency_key: randomUUID(),
    });
    returnId = String(returned.id);
  }

  // 5. move the rows to last month (triggers off for this one transaction)
  await db.query("begin");
  try {
    await db.query("set local session_replication_role = replica");
    const receiptAt = momentIn(month.key, HISTORY_RECEIPT_DAY, 9);
    await db.query(
      `update public.inbound_receipts
          set created_at = $2, closed_at = $2::timestamptz + interval '1 hour', received_date = $3::date
        where id = $1`,
      [receiptId, receiptAt, receiptAt.slice(0, 10)],
    );
    await db.query(
      "update public.stock_movements set created_at = $2 where reference_type = 'inbound_receipt' and reference_id = $1",
      [receiptId, receiptAt],
    );
    for (const [index, order] of HISTORY_ORDERS.entries()) {
      const shipped = momentIn(month.key, order.day, 14);
      await db.query(
        `update public.orders
            set created_at = $2::timestamptz - interval '5 hours',
                picking_started_at = $2::timestamptz - interval '3 hours',
                packed_at = $2::timestamptz - interval '1 hour',
                shipped_at = $2,
                sla_due_at = $2::timestamptz + interval '6 hours'
          where id = $1`,
        [orderIds[index], shipped],
      );
      await db.query(
        "update public.stock_movements set created_at = $2::timestamptz - interval '3 hours' where reference_type = 'order' and reference_id = $1",
        [orderIds[index], shipped],
      );
      await db.query(
        `update public.order_picks set picked_at = $2::timestamptz - interval '3 hours'
          where order_item_id in (select id from public.order_items where order_id = $1)`,
        [orderIds[index], shipped],
      );
    }
    const issuedAt = momentIn(month.key, HISTORY_ISSUE.day, 11);
    await db.query(
      "update public.outbound_issues set created_at = $2, closed_at = $2::timestamptz + interval '1 hour' where id = $1",
      [issueId, issuedAt],
    );
    await db.query(
      "update public.stock_movements set created_at = $2 where reference_type = 'outbound_issue' and reference_id = $1",
      [issueId, issuedAt],
    );
    const returnedAt = momentIn(month.key, HISTORY_RETURN.day, 10);
    await db.query("update public.returns set received_at = $2 where id = $1", [
      returnId,
      returnedAt,
    ]);
    await db.query(
      "update public.stock_movements set created_at = $2 where reference_type = 'return' and reference_id = $1",
      [returnId, returnedAt],
    );
    await db.query("commit");
  } catch (error) {
    await db.query("rollback");
    throw error;
  }
  return { month: month.key, created: true };
}

const AGED = [
  {
    sku: "DEMO-AGE-45",
    name: "ครีมกันแดดสัตว์เลี้ยง (ตัวอย่างค้างสต็อก 45 วัน)",
    qty: 18,
    days: 45,
  },
  {
    sku: "DEMO-AGE-75",
    name: "ที่นอนแมวพับได้ (ตัวอย่างค้างสต็อก 75 วัน)",
    qty: 12,
    days: 75,
  },
  {
    sku: "DEMO-AGE-120",
    name: "โถอาหารเซรามิก (ตัวอย่างค้างสต็อก 120 วัน)",
    qty: 25,
    days: 120,
  },
] as const;

export async function seedAgedStock(db: pg.Client): Promise<boolean> {
  const ctx = await makeContext(db, "BRAND-DEMO");
  const have = await db.query<{ sku: string }>(
    "select sku from public.products where customer_id = $1 and sku like 'DEMO-AGE-%'",
    [ctx.customerId],
  );
  if (have.rows.length >= AGED.length) return false;
  const known = new Set(have.rows.map((row) => row.sku));
  const location = (
    await db.query<{ id: string }>(
      "select id from public.locations where warehouse_id = $1 and kind = 'storage' and is_active order by code desc limit 1",
      [ctx.warehouseId],
    )
  ).rows[0];
  if (!location) throw new Error("no storage location for the aged demo stock");
  const receipt = await call<Row>(ctx.client, "create_inbound_receipt", {
    p_customer_id: ctx.customerId,
    p_warehouse_id: ctx.warehouseId,
    p_supplier_invoice_no: `INV-DEMO-AGED-${Date.now().toString(36).toUpperCase()}`,
    p_activity_ref: "สต็อกค้างตัวอย่าง",
    p_received_date: null,
    p_note: null,
    p_idempotency_key: randomUUID(),
  });
  const created: { id: string; days: number }[] = [];
  for (const item of AGED) {
    if (known.has(item.sku)) continue;
    const product = (
      await db.query<{ id: string }>(
        `insert into public.products (customer_id, sku, name, track_lots, track_expiry, track_serial)
         values ($1, $2, $3, false, false, false) returning id`,
        [ctx.customerId, item.sku, item.name],
      )
    ).rows[0];
    if (!product) throw new Error("aged demo product was not created");
    await call(ctx.client, "receive_stock", {
      p_receipt_id: receipt.id,
      p_product_id: product.id,
      p_location_id: location.id,
      p_qty: item.qty,
      p_uom: null,
      p_lot_no: null,
      p_expiry_date: null,
      p_note: null,
      p_idempotency_key: randomUUID(),
    });
    created.push({ id: product.id, days: item.days });
  }
  await call(ctx.client, "close_inbound_receipt", {
    p_receipt_id: receipt.id,
    p_discrepancy_note: null,
    p_idempotency_key: randomUUID(),
  });
  await db.query("begin");
  try {
    await db.query("set local session_replication_role = replica");
    for (const item of created) {
      await db.query(
        "update public.stock_movements set created_at = now() - make_interval(days => $2) where product_id = $1",
        [item.id, item.days],
      );
    }
    await db.query("commit");
  } catch (error) {
    await db.query("rollback");
    throw error;
  }
  return true;
}

export type DemoCount = {
  countNo: string;
  id: string;
  lines: {
    sku: string;
    location: string;
    lot: string | null;
    system: number;
  }[];
};

// Cancels the demo counts of earlier rehearsals (they would block a new one) and opens a fresh
// blind count of two products, for the live count in the demo. Returns what the system holds, so
// the presenter knows what to count and by how much to be "wrong".
export async function prepareDemoCount(db: pg.Client): Promise<DemoCount> {
  const ctx = await makeContext(db, "BRAND-DEMO");
  const stale = await db.query<{ id: string }>(
    "select id from public.stock_counts where warehouse_id = $1 and status in ('open', 'submitted') and note like 'DEMO%'",
    [ctx.warehouseId],
  );
  if (stale.rows.length > 0) {
    const admin = await adminClient();
    for (const row of stale.rows) {
      await call(admin, "cancel_stock_count", {
        p_count_id: row.id,
        p_reason: "เตรียมข้อมูลสาธิตรอบใหม่",
        p_idempotency_key: randomUUID(),
      });
    }
  }
  // Two products that sit on one shelf only (storage), so counting them is two lines and nothing
  // is left over that would have to be confirmed as zero.
  const skus = (
    await db.query<{ sku: string }>(
      `select p.sku
         from public.products p
         join public.stock_levels sl on sl.product_id = p.id and sl.on_hand > 0
         join public.locations loc on loc.id = sl.location_id
        where p.customer_id = $1 and p.is_active and not p.track_serial
        group by p.id, p.sku
       having count(*) = 1 and bool_and(loc.kind = 'storage')
        order by p.sku limit 2`,
      [ctx.customerId],
    )
  ).rows.map((row) => row.sku);
  if (skus.length < 2) throw new Error("no two single-shelf demo products");
  const created = await call<Row>(ctx.client, "create_stock_count", {
    p_warehouse_id: ctx.warehouseId,
    p_scope: {
      type: "products",
      product_ids: skus.map((sku) => ctx.products[sku]),
    },
    p_blind: true,
    p_note: "DEMO นับสต็อกสาธิต",
    p_idempotency_key: randomUUID(),
  });
  const lines = (
    await db.query<{
      sku: string;
      location: string;
      lot: string | null;
      system: number;
    }>(
      `select p.sku, loc.code as location, l.lot_no as lot, sl.on_hand as system
         from public.stock_levels sl
         join public.products p on p.id = sl.product_id
         join public.locations loc on loc.id = sl.location_id
         left join public.lots l on l.id = sl.lot_id
        where p.customer_id = $1 and p.sku = any($2) and sl.on_hand > 0 and not p.track_serial
        order by p.sku, loc.code`,
      [ctx.customerId, skus],
    )
  ).rows;
  return { countNo: String(created.count_no), id: String(created.id), lines };
}
