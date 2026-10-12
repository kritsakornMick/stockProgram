import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";

import {
  adminClient,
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

// Phase 5: stock counts and billing under parallel callers.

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

function createCount(client: Client, fx: Fixture, scope: object) {
  return call(client, "create_stock_count", {
    p_warehouse_id: fx.warehouseId,
    p_scope: scope as never,
    p_blind: true,
    p_note: null,
    p_idempotency_key: randomUUID(),
  });
}

function countLine(
  client: Client,
  countId: string,
  productId: string,
  locationId: string,
  qty: number,
) {
  return call(client, "submit_count_line", {
    p_count_id: countId,
    p_product_id: productId,
    p_location_id: locationId,
    p_lot_id: null,
    p_counted_qty: qty,
    p_idempotency_key: randomUUID(),
  });
}

// The last month as YYYY-MM-01 (Bangkok), the month the invoices below are made for.
function lastMonthStart(): string {
  const bangkok = new Date(Date.now() + 7 * 3_600_000);
  let year = bangkok.getUTCFullYear();
  let month = bangkok.getUTCMonth();
  if (month === 0) {
    year -= 1;
    month = 12;
  }
  return `${year}-${String(month).padStart(2, "0")}-01`;
}

// 1. Two people count the same shelf at the same moment.
defineTest(
  "12 parallel submit_count_line for the same line: all succeed, one active line, the rest superseded",
  async () => {
    const client = await staffClient();
    await withFixture(async (fx) => {
      const product = await createProduct(fx, "CONC-CNT");
      await seedStock(
        client,
        await createReceipt(client, fx),
        product,
        fx.s1,
        20,
      );
      const created = await createCount(client, fx, {
        type: "locations",
        location_ids: [fx.s1],
      });
      assert.ok(created.ok, `create_stock_count failed: ${created.code}`);
      const countId = (created.data as { id: string }).id;
      const outcomes = await Promise.all(
        Array.from({ length: 12 }, (_, index) =>
          countLine(client, countId, product, fx.s1, 10 + index),
        ),
      );
      const result = tally(outcomes);
      assert.equal(result.ok, 12, `outcomes: ${JSON.stringify(result)}`);
      const { rows } = await fx.db.query<{ active: string; old: string }>(
        `select count(*) filter (where not superseded)::text as active,
                count(*) filter (where superseded)::text as old
           from public.stock_count_lines where count_id = $1`,
        [countId],
      );
      assert.equal(rows[0]?.active, "1", "exactly one active line");
      assert.equal(rows[0]?.old, "11", "the other eleven are history");
      // the recount chain is one line long: every superseded line has a successor
      const chain = await fx.db.query<{ n: string }>(
        `select count(*)::text as n from public.stock_count_lines l
          where l.count_id = $1 and l.recount_of is not null`,
        [countId],
      );
      assert.equal(chain.rows[0]?.n, "11");
      // the system quantity of every version is the stock then (nothing moved): 20
      const systems = await fx.db.query<{ n: string }>(
        `select count(*)::text as n from public.stock_count_lines
          where count_id = $1 and system_qty_at_count <> 20`,
        [countId],
      );
      assert.equal(systems.rows[0]?.n, "0");
    });
  },
);

// 2. Two counts over the same shelf cannot both be open.
defineTest(
  "6 parallel create_stock_count over the same locations: exactly one succeeds",
  async () => {
    const client = await staffClient();
    await withFixture(async (fx) => {
      const outcomes = await Promise.all(
        Array.from({ length: 6 }, () =>
          createCount(client, fx, { type: "all" }),
        ),
      );
      const result = tally(outcomes);
      assert.equal(result.ok, 1, `outcomes: ${JSON.stringify(result)}`);
      assert.deepEqual(result.failures, { COUNT_ALREADY_OPEN: 5 });
    });
  },
);

// 3. The approval and picks happen together: the ledger stays consistent whoever is first.
defineTest(
  "approve_stock_count racing with 4 parallel picks: the ledger is consistent in either order (4 rounds)",
  async () => {
    const staff = await staffClient();
    const admin = await adminClient();
    for (let round = 0; round < 4; round += 1) {
      await withFixture(async (fx) => {
        const product = await createProduct(fx, "CONC-APR");
        // 5 units on the shelf, the count finds 3 (-2), and 4 units are about to be picked
        await seedStock(
          staff,
          await createReceipt(staff, fx),
          product,
          fx.s1,
          5,
        );
        const created = await createCount(staff, fx, {
          type: "locations",
          location_ids: [fx.s1],
        });
        assert.ok(created.ok, `create_stock_count failed: ${created.code}`);
        const countId = (created.data as { id: string }).id;
        assert.ok((await countLine(staff, countId, product, fx.s1, 3)).ok);
        const submitted = await call(staff, "submit_stock_count", {
          p_count_id: countId,
          p_idempotency_key: randomUUID(),
          p_confirm_uncounted_zero: false,
        });
        assert.ok(submitted.ok, `submit failed: ${submitted.code}`);

        const order = await call(staff, "create_order", {
          p_customer_id: fx.customerId,
          p_warehouse_id: fx.warehouseId,
          p_order_no: null,
          p_recipient: RECIPIENT,
          p_note: null,
          p_items: [{ product_id: product, qty: 4 }],
          p_idempotency_key: randomUUID(),
        });
        assert.ok(order.ok, `create_order failed: ${order.code}`);
        const orderId = (order.data as { id: string }).id;
        const { rows: items } = await fx.db.query<{ id: string }>(
          "select id from public.order_items where order_id = $1",
          [orderId],
        );
        const itemId = items[0]?.id as string;

        const outcomes = await Promise.all([
          call(admin, "approve_stock_count", {
            p_count_id: countId,
            p_idempotency_key: randomUUID(),
          }),
          ...Array.from({ length: 4 }, () =>
            call(staff, "pick_item", {
              p_order_item_id: itemId,
              p_location_id: fx.s1,
              p_lot_id: null,
              p_qty: 1,
              p_idempotency_key: randomUUID(),
            }),
          ),
        ]);
        const [approval, ...picks] = outcomes;
        const picked = picks.filter((outcome) => outcome.ok).length;
        const { rows: moves } = await fx.db.query<{ n: string }>(
          `select count(*)::text as n from public.stock_movements
            where reference_id = $1 and movement_type = 'count'`,
          [countId],
        );
        const after = await onHand(fx, product);
        if (approval?.ok) {
          assert.equal(moves[0]?.n, "1", "one count movement");
          assert.equal(after, 5 - picked - 2, "stock = 5 - picked - 2");
        } else {
          // the picks left too little for the -2: nothing was applied
          assert.equal(approval?.code, "COUNT_CONFLICT");
          assert.equal(moves[0]?.n, "0");
          assert.equal(after, 5 - picked);
        }
        assert.ok(after >= 0, "never negative");
        await assertLedger(fx, [product]);
        await assertCost(fx, [product]);
      });
    }
  },
);

// 4. Invoice numbers are unique when several merchants are finalized at once.
defineTest(
  "5 parallel finalize_invoice for different merchants: 5 different invoice numbers",
  async () => {
    const admin = await adminClient();
    const month = lastMonthStart();
    const fixtures: Fixture[] = [];
    try {
      for (let index = 0; index < 5; index += 1) {
        fixtures.push(await createFixture());
      }
      const drafts = await Promise.all(
        fixtures.map((fx) =>
          call(admin, "generate_invoice_draft", {
            p_customer_id: fx.customerId,
            p_month: month,
            p_idempotency_key: randomUUID(),
          }),
        ),
      );
      for (const draft of drafts) {
        assert.ok(draft.ok, `generate_invoice_draft failed: ${draft.code}`);
      }
      const outcomes = await Promise.all(
        drafts.map((draft) =>
          call(admin, "finalize_invoice", {
            p_invoice_id: (draft.data as { id: string }).id,
            p_idempotency_key: randomUUID(),
          }),
        ),
      );
      const result = tally(outcomes);
      assert.equal(result.ok, 5, `outcomes: ${JSON.stringify(result)}`);
      const numbers = outcomes.map(
        (outcome) => (outcome.data as { invoice_no: string }).invoice_no,
      );
      assert.equal(new Set(numbers).size, 5, `numbers: ${numbers.join(", ")}`);
      for (const number of numbers) {
        assert.match(number, /^INV-\d{6}-\d{4,}$/);
      }
    } finally {
      for (const fx of fixtures) await fx.cleanup();
    }
  },
);

// 5. Computing the same month twice at once gives one draft, not two.
defineTest(
  "8 parallel generate_invoice_draft for one customer and month: one invoice, the lines of one computation",
  async () => {
    const admin = await adminClient();
    await withFixture(async (fx) => {
      const month = lastMonthStart();
      const outcomes = await Promise.all(
        Array.from({ length: 8 }, () =>
          call(admin, "generate_invoice_draft", {
            p_customer_id: fx.customerId,
            p_month: month,
            p_idempotency_key: randomUUID(),
          }),
        ),
      );
      const result = tally(outcomes);
      assert.equal(result.ok, 8, `outcomes: ${JSON.stringify(result)}`);
      const { rows } = await fx.db.query<{ invoices: string; lines: string }>(
        `select (select count(*) from public.invoices where customer_id = $1)::text as invoices,
                (select count(*) from public.invoice_lines l join public.invoices i on i.id = l.invoice_id where i.customer_id = $1)::text as lines`,
        [fx.customerId],
      );
      assert.equal(rows[0]?.invoices, "1", "one invoice");
      // the placeholder rates give the monthly minimum and nothing else for a customer without activity
      assert.equal(rows[0]?.lines, "1", "no duplicated lines");
    });
  },
);
