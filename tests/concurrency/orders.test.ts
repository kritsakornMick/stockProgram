import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";

import { createClient } from "@supabase/supabase-js";

import { withAppSettings } from "../../scripts/lib/app-settings";
import { rpc } from "../../src/lib/supabase/rpc";
import type { Database } from "../../src/types/database";
import {
  assertCost,
  assertLedger,
  call,
  createFixture,
  createProduct,
  createReceipt,
  defineTest,
  onHand,
  seedStock,
  staffClient,
  tally,
  type Client,
  type Fixture,
} from "./support";

// Phase 4: orders under parallel callers. Reservations, picks, and the end of an order must stay
// consistent however many callers race.

async function withFixture(run: (fx: Fixture) => Promise<void>): Promise<void> {
  const fx = await createFixture();
  try {
    await run(fx);
  } finally {
    await fx.cleanup();
  }
}

const RECIPIENT = {
  name: "ผู้รับทดสอบ",
  phone: "0812345678",
  address: "1 ถนนทดสอบ เขตทดสอบ",
  postcode: "10110",
};

function createOrder(
  client: Client,
  fx: Fixture,
  productId: string,
  qty: number,
  orderNo?: string,
) {
  return call(client, "create_order", {
    p_customer_id: fx.customerId,
    p_warehouse_id: fx.warehouseId,
    p_order_no: orderNo ?? null,
    p_recipient: RECIPIENT,
    p_note: null,
    p_items: [{ product_id: productId, qty }],
    p_idempotency_key: randomUUID(),
  });
}

async function reserved(fx: Fixture, productId: string): Promise<number> {
  const { rows } = await fx.db.query<{ n: string }>(
    `select coalesce(sum(oi.qty - oi.picked_qty), 0)::text as n
       from public.order_items oi join public.orders o on o.id = oi.order_id
      where oi.product_id = $1 and o.status in ('pending', 'picking')`,
    [productId],
  );
  return Number(rows[0]?.n ?? 0);
}

async function newOrderId(
  client: Client,
  fx: Fixture,
  productId: string,
  qty: number,
): Promise<{ orderId: string; itemId: string }> {
  const created = await createOrder(client, fx, productId, qty);
  assert.ok(created.ok, `create_order failed: ${created.code}`);
  const orderId = (created.data as { id: string }).id;
  const { rows } = await fx.db.query<{ id: string }>(
    "select id from public.order_items where order_id = $1",
    [orderId],
  );
  return { orderId, itemId: rows[0]?.id as string };
}

function pick(
  client: Client,
  itemId: string,
  locationId: string,
  qty: number,
  serials?: string[],
) {
  return call(client, "pick_item", {
    p_order_item_id: itemId,
    p_location_id: locationId,
    p_lot_id: null,
    p_qty: qty,
    p_idempotency_key: randomUUID(),
    p_serials: serials,
  });
}

// 1. The core promise: the system never promises more than it has.
defineTest(
  "20 parallel create_order for 1 unit with 10 available: exactly 10 succeed",
  async () => {
    const client = await staffClient();
    await withFixture(async (fx) => {
      const product = await createProduct(fx, "CONC-ORD");
      await seedStock(
        client,
        await createReceipt(client, fx),
        product,
        fx.s1,
        10,
      );
      const outcomes = await Promise.all(
        Array.from({ length: 20 }, () => createOrder(client, fx, product, 1)),
      );
      const result = tally(outcomes);
      assert.equal(result.ok, 10, `successes: ${JSON.stringify(result)}`);
      assert.deepEqual(result.failures, { INSUFFICIENT_AVAILABLE: 10 });
      assert.equal(await reserved(fx, product), 10);
      assert.equal(
        await onHand(fx, product),
        10,
        "creating orders moves no stock",
      );
    });
  },
);

// 2. Two files that both want most of the same SKU cannot both fit.
defineTest(
  "two parallel import_orders competing for the same SKU never reserve more than available",
  async () => {
    const client = await staffClient();
    await withFixture(async (fx) => {
      const product = await createProduct(fx, "CONC-IMP");
      await seedStock(
        client,
        await createReceipt(client, fx),
        product,
        fx.s1,
        10,
      );
      const file = (prefix: string) =>
        Array.from({ length: 6 }, (_, index) => ({
          order_no: `${prefix}-${index}`,
          recipient_name: RECIPIENT.name,
          recipient_address: RECIPIENT.address,
          sku: "CONC-IMP",
          qty: 1,
        }));
      const outcomes = await Promise.all(
        ["A", "B"].map((prefix) =>
          call(client, "import_orders", {
            p_customer_id: fx.customerId,
            p_warehouse_id: fx.warehouseId,
            p_rows: file(prefix),
            p_idempotency_key: randomUUID(),
          }),
        ),
      );
      const result = tally(outcomes);
      assert.equal(
        result.ok,
        1,
        `exactly one file fits: ${JSON.stringify(result)}`,
      );
      assert.deepEqual(result.failures, { INSUFFICIENT_AVAILABLE: 1 });
      assert.equal(await reserved(fx, product), 6);
    });
  },
);

// 3. A line can never be picked beyond its quantity.
defineTest(
  "12 parallel picks of 1 on a line of 5: exactly 5 succeed, the rest are OVER_PICK",
  async () => {
    const client = await staffClient();
    await withFixture(async (fx) => {
      const product = await createProduct(fx, "CONC-PICK");
      await seedStock(
        client,
        await createReceipt(client, fx),
        product,
        fx.s1,
        20,
      );
      const { itemId, orderId } = await newOrderId(client, fx, product, 5);
      const outcomes = await Promise.all(
        Array.from({ length: 12 }, () => pick(client, itemId, fx.s1, 1)),
      );
      const result = tally(outcomes);
      assert.equal(result.ok, 5, `successes: ${JSON.stringify(result)}`);
      assert.deepEqual(result.failures, { OVER_PICK: 7 });
      const { rows } = await fx.db.query<{
        picked_qty: number;
        status: string;
      }>(
        `select oi.picked_qty, o.status::text from public.order_items oi
           join public.orders o on o.id = oi.order_id where oi.id = $1 and o.id = $2`,
        [itemId, orderId],
      );
      assert.equal(rows[0]?.picked_qty, 5);
      assert.equal(rows[0]?.status, "picking");
      assert.equal(await onHand(fx, product), 15);
      await assertLedger(fx, [product]);
    });
  },
);

// 4. Packing and cancelling the same order at the same time: one wins, the state is consistent.
defineTest(
  "parallel mark_packed and cancel_order on the same order: exactly one wins (5 rounds)",
  async () => {
    const client = await staffClient();
    await withFixture(async (fx) => {
      const product = await createProduct(fx, "CONC-END");
      await seedStock(
        client,
        await createReceipt(client, fx),
        product,
        fx.s1,
        30,
      );
      for (let round = 0; round < 5; round += 1) {
        const { itemId, orderId } = await newOrderId(client, fx, product, 3);
        const picked = await pick(client, itemId, fx.s1, 3);
        assert.ok(picked.ok, `pick failed: ${picked.code}`);
        const outcomes = await Promise.all([
          call(client, "mark_packed", {
            p_order_id: orderId,
            p_idempotency_key: randomUUID(),
          }),
          call(client, "cancel_order", {
            p_order_id: orderId,
            p_reason: "ยกเลิกพร้อมกับแพ็ก",
            p_idempotency_key: randomUUID(),
          }),
        ]);
        const result = tally(outcomes);
        assert.equal(result.ok, 1, `round ${round}: ${JSON.stringify(result)}`);
        assert.deepEqual(result.failures, { INVALID_STATUS_TRANSITION: 1 });
        const { rows } = await fx.db.query<{
          status: string;
          picked: string;
          live: string;
        }>(
          `select o.status::text, oi.picked_qty::text as picked,
                  (select coalesce(sum(qty), 0)::text from public.order_picks p where p.order_item_id = oi.id and not p.reversed) as live
             from public.orders o join public.order_items oi on oi.order_id = o.id where o.id = $1`,
          [orderId],
        );
        const state = rows[0];
        if (state?.status === "packed") {
          assert.equal(state.picked, "3");
          assert.equal(state.live, "3");
        } else {
          assert.equal(state?.status, "cancelled");
          assert.equal(state?.picked, "0");
          assert.equal(state?.live, "0");
        }
      }
      await assertLedger(fx, [product]);
      await assertCost(fx, [product]);
    });
  },
);

// 5. An order and a goods issue race for the same last units.
defineTest(
  "a create_order and an issue_stock racing for the same 10 units: only one fits",
  async () => {
    const client = await staffClient();
    await withFixture(async (fx) => {
      const product = await createProduct(fx, "CONC-MIX");
      await seedStock(
        client,
        await createReceipt(client, fx),
        product,
        fx.s1,
        10,
      );
      for (let round = 0; round < 3; round += 1) {
        const issue = await call(client, "create_outbound_issue", {
          p_customer_id: fx.customerId,
          p_warehouse_id: fx.warehouseId,
          p_delivery_doc_no: null,
          p_activity_ref: "race",
          p_ship_to: "drop",
          p_delivered_date: null,
          p_note: null,
          p_idempotency_key: randomUUID(),
        });
        assert.ok(issue.ok);
        const issueId = (issue.data as { id: string }).id;
        const outcomes = await Promise.all([
          createOrder(client, fx, product, 10),
          call(client, "issue_stock", {
            p_issue_id: issueId,
            p_product_id: product,
            p_qty: 10,
            p_uom: null,
            p_allocations: null,
            p_override_reason: null,
            p_idempotency_key: randomUUID(),
          }),
        ]);
        const result = tally(outcomes);
        assert.equal(result.ok, 1, `round ${round}: ${JSON.stringify(result)}`);
        const code = Object.keys(result.failures)[0];
        assert.ok(
          code === "INSUFFICIENT_AVAILABLE" || code === "INSUFFICIENT_STOCK",
          `unexpected failure ${code}`,
        );
        // Reset for the next round: undo whichever won.
        if (outcomes[0]?.ok) {
          const orderId = (outcomes[0].data as { id: string }).id;
          const cancelled = await call(client, "cancel_order", {
            p_order_id: orderId,
            p_reason: "รอบทดสอบถัดไป",
            p_idempotency_key: randomUUID(),
          });
          assert.ok(cancelled.ok);
        } else {
          await seedStock(
            client,
            await createReceipt(client, fx),
            product,
            fx.s1,
            10,
          );
        }
      }
      await assertLedger(fx, [product]);
    });
  },
);

// 6. A serial can be picked by only one order.
defineTest(
  "8 parallel picks of the same serial on 8 orders: exactly one wins",
  async () => {
    const client = await staffClient();
    await withFixture(async (fx) => {
      // Serial numbers are off in the dev database (owner decision 2026-10-13): this test
      // switches them on for its own run and puts the owner's value back.
      await withAppSettings(fx.db, { feature_serials: true }, async () => {
        const product = await createProduct(fx, "CONC-SER");
        await fx.db.query(
          "update public.products set track_serial = true where id = $1",
          [product],
        );
        await seedStock(
          client,
          await createReceipt(client, fx),
          product,
          fx.s1,
          8,
          undefined,
          undefined,
          [
            "SER-1",
            "SER-2",
            "SER-3",
            "SER-4",
            "SER-5",
            "SER-6",
            "SER-7",
            "SER-8",
          ],
        );
        const items = await Promise.all(
          Array.from({ length: 8 }, () => newOrderId(client, fx, product, 1)),
        );
        const outcomes = await Promise.all(
          items.map((item) => pick(client, item.itemId, fx.s1, 1, ["SER-1"])),
        );
        const result = tally(outcomes);
        assert.equal(result.ok, 1, JSON.stringify(result));
        assert.deepEqual(result.failures, { SERIAL_NOT_AT_LOCATION: 7 });
        assert.equal(await onHand(fx, product), 7);
        await assertLedger(fx, [product]);
      });
    });
  },
);

// 7. The tracking page limit counts atomically.
defineTest(
  "50 parallel rate_limit_hit on one bucket with limit 10: exactly 10 are allowed",
  async () => {
    const service = createClient<Database>(
      process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
      process.env.SUPABASE_SECRET_KEY ?? "",
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
    const bucket = `conc-${randomUUID()}`;
    const results = await Promise.all(
      Array.from({ length: 50 }, async () => {
        const { data, error } = await rpc(service, "rate_limit_hit", {
          p_bucket: bucket,
          p_limit: 10,
          p_window_seconds: 3600,
        });
        assert.equal(error, null);
        return data === true;
      }),
    );
    assert.equal(results.filter(Boolean).length, 10);
    await service.from("rate_limits").delete().eq("bucket", bucket);
  },
);
