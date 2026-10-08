import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";

import { rpc } from "../../src/lib/supabase/rpc";
import {
  assertCost,
  assertLedger,
  call,
  createFixture,
  createLot,
  createProduct,
  createReceipt,
  defineTest,
  movementCount,
  onHand,
  poolAvg,
  seedStock,
  staffClient,
  tally,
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

function adjustArgs(fx: Fixture, productId: string, qty: number) {
  return {
    p_product_id: productId,
    p_location_id: fx.s1,
    p_lot_id: null,
    p_qty_change: qty,
    p_reason_code: "count_mismatch",
    p_reason_note: null,
    p_idempotency_key: randomUUID(),
  };
}

// 1. Stock can never go below zero, however many callers race for the last units.
defineTest(
  "30 parallel adjust_stock(-1) on 10 units: exactly 10 succeed",
  async () => {
    const client = await staffClient();
    await withFixture(async (fx) => {
      const product = await createProduct(fx, "CONC-ADJ");
      await seedStock(
        client,
        await createReceipt(client, fx),
        product,
        fx.s1,
        10,
      );

      const outcomes = await Promise.all(
        Array.from({ length: 30 }, () =>
          call(client, "adjust_stock", adjustArgs(fx, product, -1)),
        ),
      );
      const result = tally(outcomes);
      assert.equal(result.ok, 10, `successes: ${JSON.stringify(result)}`);
      assert.deepEqual(result.failures, { INSUFFICIENT_STOCK: 20 });
      assert.equal(await onHand(fx, product), 0);
      assert.equal(
        await movementCount(fx, product),
        11,
        "1 receive + 10 adjustments",
      );
      await assertLedger(fx, [product]);
    });
  },
);

// 2. Opposite transfers lock the same two rows in the same order: no deadlock, units conserved.
defineTest(
  "20 transfers A to B and 20 B to A in parallel: no deadlock, units conserved",
  async () => {
    const client = await staffClient();
    await withFixture(async (fx) => {
      const product = await createProduct(fx, "CONC-TRF");
      const receipt = await createReceipt(client, fx);
      await seedStock(client, receipt, product, fx.s1, 20);
      await seedStock(client, receipt, product, fx.s2, 20);

      const transfer = (from: string, to: string) =>
        call(client, "transfer_stock", {
          p_product_id: product,
          p_lot_id: null,
          p_from_location_id: from,
          p_to_location_id: to,
          p_qty: 1,
          p_idempotency_key: randomUUID(),
        });
      const outcomes = await Promise.all([
        ...Array.from({ length: 20 }, () => transfer(fx.s1, fx.s2)),
        ...Array.from({ length: 20 }, () => transfer(fx.s2, fx.s1)),
      ]);
      const result = tally(outcomes);
      assert.deepEqual(
        result.failures,
        {},
        `failures: ${JSON.stringify(result)}`,
      );
      assert.equal(result.ok, 40);
      assert.equal(await onHand(fx, product), 40, "units are conserved");
      assert.equal(await onHand(fx, product, fx.s1), 20);
      assert.equal(await onHand(fx, product, fx.s2), 20);
      await assertLedger(fx, [product]);
    });
  },
);

// 3. The same idempotency key sent 10 times at once changes the stock once.
defineTest(
  "the same idempotency key sent 10 times in parallel creates one movement",
  async () => {
    const client = await staffClient();
    await withFixture(async (fx) => {
      const product = await createProduct(fx, "CONC-IDEM");
      await seedStock(
        client,
        await createReceipt(client, fx),
        product,
        fx.s1,
        50,
      );

      const args = adjustArgs(fx, product, -5);
      const outcomes = await Promise.all(
        Array.from({ length: 10 }, () => call(client, "adjust_stock", args)),
      );
      const result = tally(outcomes);
      assert.equal(
        result.ok,
        10,
        `every call answers: ${JSON.stringify(result)}`,
      );
      const responses = new Set(outcomes.map((o) => JSON.stringify(o.data)));
      assert.equal(
        responses.size,
        1,
        "every call gets the same stored response",
      );
      assert.equal(await onHand(fx, product), 45);
      assert.equal(
        await movementCount(fx, product),
        2,
        "1 receive + exactly 1 adjustment",
      );
      await assertLedger(fx, [product]);
    });
  },
);

// 4. Many scanners on one receipt at the same time, including the first receipt of a new lot.
defineTest(
  "20 parallel receive_stock on one receipt are all correct",
  async () => {
    const client = await staffClient();
    await withFixture(async (fx) => {
      const plain = await createProduct(fx, "CONC-RCV");
      const lotted = await createProduct(fx, "CONC-RCV-LOT", { lots: true });
      const receipt = await createReceipt(client, fx);

      const receive = (product: string, qty: number, lot?: boolean) =>
        call(client, "receive_stock", {
          p_receipt_id: receipt,
          p_product_id: product,
          p_location_id: fx.s1,
          p_qty: qty,
          p_uom: null,
          p_lot_no: lot ? "NEW-LOT" : null,
          p_expiry_date: lot ? "2027-12-31" : null,
          p_note: null,
          p_idempotency_key: randomUUID(),
        });
      const outcomes = await Promise.all([
        ...Array.from({ length: 10 }, (_, i) => receive(plain, i + 1)),
        ...Array.from({ length: 10 }, (_, i) => receive(lotted, i + 1, true)),
      ]);
      const result = tally(outcomes);
      assert.deepEqual(
        result.failures,
        {},
        `failures: ${JSON.stringify(result)}`,
      );
      assert.equal(await onHand(fx, plain), 55);
      assert.equal(await onHand(fx, lotted), 55);
      const { rows } = await fx.db.query<{ n: string }>(
        "select count(*)::text as n from public.lots where product_id = $1",
        [lotted],
      );
      assert.equal(rows[0]?.n, "1", "the new lot was created once");
      await assertLedger(fx, [plain, lotted]);
    });
  },
);

// 5. FEFO under load: two lots of 10, 15 callers issue 2 each with server allocation.
defineTest(
  "FEFO race: 15 parallel issue_stock(2) on 2 lots of 10 empties the oldest BBD first",
  async () => {
    const client = await staffClient();
    await withFixture(async (fx) => {
      const product = await createProduct(fx, "CONC-FEFO", { lots: true });
      const early = await createLot(fx, product, "EARLY", "2099-01-31");
      const late = await createLot(fx, product, "LATE", "2099-06-30");
      const receipt = await createReceipt(client, fx);
      await seedStock(client, receipt, product, fx.s1, 10, {
        lotNo: "EARLY",
        expiry: "2099-01-31",
      });
      await seedStock(client, receipt, product, fx.s1, 10, {
        lotNo: "LATE",
        expiry: "2099-06-30",
      });

      const { data, error } = await rpc(client, "create_outbound_issue", {
        p_customer_id: fx.customerId,
        p_warehouse_id: fx.warehouseId,
        p_delivery_doc_no: null,
        p_activity_ref: null,
        p_ship_to: null,
        p_delivered_date: null,
        p_note: null,
        p_idempotency_key: randomUUID(),
      });
      assert.equal(error, null);
      const issueId = (data as { id: string }).id;

      const outcomes = await Promise.all(
        Array.from({ length: 15 }, () =>
          call(client, "issue_stock", {
            p_issue_id: issueId,
            p_product_id: product,
            p_qty: 2,
            p_uom: null,
            p_allocations: null,
            p_override_reason: null,
            p_idempotency_key: randomUUID(),
          }),
        ),
      );
      const result = tally(outcomes);
      assert.equal(result.ok, 10, `successes: ${JSON.stringify(result)}`);
      assert.deepEqual(result.failures, { INSUFFICIENT_STOCK: 5 });
      assert.equal(await onHand(fx, product, undefined, early), 0);
      assert.equal(await onHand(fx, product, undefined, late), 0);

      const { rows } = await fx.db.query<{
        early_max: string;
        late_min: string;
      }>(
        `select max(id) filter (where lot_id = $2)::text as early_max,
              min(id) filter (where lot_id = $3)::text as late_min
         from public.stock_movements where product_id = $1 and movement_type = 'issue'`,
        [product, early, late],
      );
      assert.ok(
        Number(rows[0]?.early_max) < Number(rows[0]?.late_min),
        "every issue from the early lot happened before any issue from the late lot",
      );
      await assertLedger(fx, [product]);
    });
  },
);

// 6. Document numbers stay unique when many receipts are created at once.
defineTest(
  "20 parallel create_inbound_receipt on the same day give unique receipt numbers",
  async () => {
    const client = await staffClient();
    await withFixture(async (fx) => {
      const outcomes = await Promise.all(
        Array.from({ length: 20 }, () =>
          call(client, "create_inbound_receipt", {
            p_customer_id: fx.customerId,
            p_warehouse_id: fx.warehouseId,
            p_supplier_invoice_no: "INV-CONC",
            p_activity_ref: null,
            p_received_date: null,
            p_note: null,
            p_idempotency_key: randomUUID(),
          }),
        ),
      );
      const result = tally(outcomes);
      assert.deepEqual(
        result.failures,
        {},
        `failures: ${JSON.stringify(result)}`,
      );
      const numbers = outcomes.map(
        (o) => (o.data as { receipt_no: string }).receipt_no,
      );
      assert.equal(new Set(numbers).size, 20, "20 distinct numbers");
      for (const number of numbers)
        assert.match(number, /^GR-[0-9]{8}-[0-9]{4,}$/);
    });
  },
);

// 7. Costs (Phase 3b): the pool is locked per receipt, so the average is the exact weighted one.
defineTest(
  "20 parallel receive_stock into one pool with different costs give the exact weighted average",
  async () => {
    const client = await staffClient();
    await withFixture(async (fx) => {
      const product = await createProduct(fx, "CONC-COST");
      const receipt = await createReceipt(client, fx);
      // 5 EA each at 10.00, 11.50, 13.00 ... (in cents, so the expected value is exact)
      const costs = Array.from({ length: 20 }, (_, i) => 1000 + i * 150);
      const outcomes = await Promise.all(
        costs.map((cents) =>
          call(client, "receive_stock", {
            p_receipt_id: receipt,
            p_product_id: product,
            p_location_id: fx.s1,
            p_qty: 5,
            p_uom: null,
            p_lot_no: null,
            p_expiry_date: null,
            p_note: null,
            p_idempotency_key: randomUUID(),
            p_unit_cost: cents / 100,
          }),
        ),
      );
      const result = tally(outcomes);
      assert.deepEqual(
        result.failures,
        {},
        `failures: ${JSON.stringify(result)}`,
      );
      assert.equal(await onHand(fx, product), 100);
      // equal quantities: the weighted average is the plain mean, 1000 + 150 * 9.5 = 2425 cents
      const expected = 24.25;
      const actual = Number(await poolAvg(fx, product));
      assert.ok(
        Math.abs(actual - expected) <= 0.002,
        `average ${actual} should be ${expected} within 0.002`,
      );
      await assertCost(fx, [product]);
      await assertLedger(fx, [product]);
    });
  },
);

// 8. Costs: FEFO issues over two lots while receipts arrive into the same lots. The pools are
// locked up front in a fixed order, so there is no deadlock, and the cost rule holds afterwards.
defineTest(
  "parallel FEFO issues across 2 lots while receipts arrive into the same lots: no deadlock, cost holds",
  async () => {
    const client = await staffClient();
    await withFixture(async (fx) => {
      const product = await createProduct(fx, "CONC-COSTFEFO", { lots: true });
      await createLot(fx, product, "EARLY", "2099-01-31");
      await createLot(fx, product, "LATE", "2099-06-30");
      const receipt = await createReceipt(client, fx);
      const early = { lotNo: "EARLY", expiry: "2099-01-31" };
      const late = { lotNo: "LATE", expiry: "2099-06-30" };
      await seedStock(client, receipt, product, fx.s1, 40, early, 10);
      await seedStock(client, receipt, product, fx.s2, 40, late, 30);

      const { data, error } = await rpc(client, "create_outbound_issue", {
        p_customer_id: fx.customerId,
        p_warehouse_id: fx.warehouseId,
        p_delivery_doc_no: null,
        p_activity_ref: null,
        p_ship_to: null,
        p_delivered_date: null,
        p_note: null,
        p_idempotency_key: randomUUID(),
      });
      assert.equal(error, null);
      const issueId = (data as { id: string }).id;

      const receive = (lot: { lotNo: string; expiry: string }, cost: number) =>
        call(client, "receive_stock", {
          p_receipt_id: receipt,
          p_product_id: product,
          p_location_id: lot.lotNo === "EARLY" ? fx.s2 : fx.s1,
          p_qty: 3,
          p_uom: null,
          p_lot_no: lot.lotNo,
          p_expiry_date: lot.expiry,
          p_note: null,
          p_idempotency_key: randomUUID(),
          p_unit_cost: cost,
        });
      const issue = (qty: number) =>
        call(client, "issue_stock", {
          p_issue_id: issueId,
          p_product_id: product,
          p_qty: qty,
          p_uom: null,
          p_allocations: null,
          p_override_reason: null,
          p_idempotency_key: randomUUID(),
        });
      const outcomes = await Promise.all([
        ...Array.from({ length: 12 }, (_, i) => issue(i % 2 === 0 ? 3 : 45)),
        ...Array.from({ length: 6 }, (_, i) => receive(early, 11 + i)),
        ...Array.from({ length: 6 }, (_, i) => receive(late, 31 + i)),
      ]);
      const result = tally(outcomes);
      assert.ok(
        Object.keys(result.failures).every(
          (code) => code === "INSUFFICIENT_STOCK",
        ),
        `only a lack of stock may fail, not a deadlock: ${JSON.stringify(result)}`,
      );
      assert.equal(
        outcomes.filter((o) => o.code === "40P01").length,
        0,
        "no deadlock",
      );
      await assertCost(fx, [product]);
      await assertLedger(fx, [product]);
    });
  },
);

// 9. Quick receive (Phase 3b D8): parallel first scans of one customer in one warehouse on one day
// create exactly one daily receipt, and every scan lands on it.
defineTest(
  "12 parallel first quick_receive of one customer create exactly one daily receipt",
  async () => {
    const client = await staffClient();
    await withFixture(async (fx) => {
      const products: string[] = [];
      for (let i = 0; i < 6; i++) {
        products.push(await createProduct(fx, `CONC-QR-${i}`));
      }
      const outcomes = await Promise.all(
        Array.from({ length: 12 }, (_, i) =>
          call(client, "quick_receive", {
            p_product_id: products[i % 6] as string,
            p_warehouse_id: fx.warehouseId,
            p_location_id: null,
            p_qty: 2,
            p_uom: null,
            p_lot_no: null,
            p_expiry_date: null,
            p_unit_cost: null,
            p_idempotency_key: randomUUID(),
          }),
        ),
      );
      const result = tally(outcomes);
      assert.deepEqual(
        result.failures,
        {},
        `failures: ${JSON.stringify(result)}`,
      );
      const { rows } = await fx.db.query<{ n: string }>(
        "select count(*)::text as n from public.inbound_receipts where customer_id = $1 and kind = 'quick'",
        [fx.customerId],
      );
      assert.equal(rows[0]?.n, "1", "exactly one quick receipt");
      const numbers = new Set(
        outcomes.map((o) => (o.data as { receipt_no: string }).receipt_no),
      );
      assert.equal(numbers.size, 1, "every scan landed on that receipt");
      for (const product of products) {
        assert.equal(await onHand(fx, product), 4);
      }
      await assertLedger(fx, products);
      await assertCost(fx, products);
    });
  },
);
