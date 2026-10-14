import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";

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

async function withFixture(run: (fx: Fixture) => Promise<void>): Promise<void> {
  const fx = await createFixture();
  try {
    await run(fx);
  } finally {
    await fx.cleanup();
  }
}

const RECIPIENT = { name: "Concurrency", address: "1 Test road" };

function shipArgs(fx: Fixture, productId: string, qty: number) {
  return {
    p_customer_id: fx.customerId,
    p_warehouse_id: fx.warehouseId,
    p_recipient: RECIPIENT,
    p_carrier: null,
    p_tracking: null,
    p_lines: [{ product_id: productId, qty }],
    p_note: null,
    p_idempotency_key: randomUUID(),
  };
}

function importArgs(fx: Fixture, sku: string, rows: number, qty: number) {
  return {
    p_customer_id: fx.customerId,
    p_warehouse_id: fx.warehouseId,
    p_rows: Array.from({ length: rows }, (_, index) => ({
      name: `Buyer ${index + 1}`,
      address: "1 Test road",
      sku,
      qty,
    })),
    p_idempotency_key: randomUUID(),
  };
}

async function stock(
  client: Client,
  fx: Fixture,
  sku: string,
  units: number,
): Promise<string> {
  const product = await createProduct(fx, sku);
  await seedStock(
    client,
    await createReceipt(client, fx),
    product,
    fx.s1,
    units,
  );
  return product;
}

// 20 shipments of 1 unit compete for 10 units: exactly 10 succeed, nothing goes below zero.
defineTest(
  "20 parallel ship_out of 1 unit on 10 units: exactly 10 succeed",
  async () => {
    const client = await staffClient();
    await withFixture(async (fx) => {
      const product = await stock(client, fx, "CONC-SHIP", 10);
      const outcomes = await Promise.all(
        Array.from({ length: 20 }, () =>
          call(client, "ship_out", shipArgs(fx, product, 1)),
        ),
      );
      const result = tally(outcomes);
      assert.equal(result.ok, 10, `successes: ${JSON.stringify(result)}`);
      assert.deepEqual(result.failures, { INSUFFICIENT_STOCK: 10 });
      assert.equal(await onHand(fx, product), 0);
      const issues = await fx.db.query(
        "select count(*)::int as n from public.outbound_issues where customer_id = $1",
        [fx.customerId],
      );
      assert.equal(issues.rows[0]?.n, 10, "no half-made shipment is left");
      await assertLedger(fx, [product]);
      await assertCost(fx, [product]);
    });
  },
);

// Two imports of 6 shipments of 1 unit each compete for 10 units: one of them gets all its
// stock, the other is refused as a whole (all or nothing), and nothing goes below zero.
defineTest(
  "2 parallel import_shipments of 6 units each on 10 units: one wins, the other is refused whole",
  async () => {
    const client = await staffClient();
    await withFixture(async (fx) => {
      const product = await stock(client, fx, "CONC-IMP", 10);
      const outcomes = await Promise.all([
        call(client, "import_shipments", importArgs(fx, "CONC-IMP", 6, 1)),
        call(client, "import_shipments", importArgs(fx, "CONC-IMP", 6, 1)),
      ]);
      const result = tally(outcomes);
      assert.equal(result.ok, 1, `successes: ${JSON.stringify(result)}`);
      assert.deepEqual(result.failures, { INSUFFICIENT_STOCK: 1 });
      assert.equal(await onHand(fx, product), 4);
      const issues = await fx.db.query(
        "select count(*)::int as n from public.outbound_issues where customer_id = $1",
        [fx.customerId],
      );
      assert.equal(
        issues.rows[0]?.n,
        6,
        "only the winning file made shipments",
      );
      await assertLedger(fx, [product]);
      await assertCost(fx, [product]);
    });
  },
);

// Shipping and cancelling at the same time: the units are never lost or created.
defineTest(
  "parallel ship_out and cancel_shipment keep the units conserved",
  async () => {
    const client = await staffClient();
    await withFixture(async (fx) => {
      const product = await stock(client, fx, "CONC-CAN", 10);
      const made = await Promise.all(
        Array.from({ length: 5 }, () =>
          call(client, "ship_out", shipArgs(fx, product, 1)),
        ),
      );
      const ids = made.map((m) => (m.data as { issue_id: string }).issue_id);
      const outcomes = await Promise.all([
        ...ids.map((id) =>
          call(client, "cancel_shipment", {
            p_issue_id: id,
            p_reason: "concurrency test",
            p_idempotency_key: randomUUID(),
          }),
        ),
        ...Array.from({ length: 5 }, () =>
          call(client, "ship_out", shipArgs(fx, product, 1)),
        ),
      ]);
      const result = tally(outcomes);
      assert.equal(result.ok, 10, `successes: ${JSON.stringify(result)}`);
      const live = await fx.db.query(
        "select count(*)::int as n from public.outbound_issues where customer_id = $1 and delivery_status = 'pending'",
        [fx.customerId],
      );
      assert.equal(await onHand(fx, product), 10 - (live.rows[0]?.n ?? 0));
      await assertLedger(fx, [product]);
      await assertCost(fx, [product]);
    });
  },
);
