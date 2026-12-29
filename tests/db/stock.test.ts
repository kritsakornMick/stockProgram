import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestDatabase } from "./database";

let db: Awaited<ReturnType<typeof createTestDatabase>>;
let admin = "";
let staff = "";

type Line = Record<string, string | number>;

async function post(
  kind: string,
  lines: Line[],
  options: { user?: string; note?: string; key?: string; party?: string } = {},
): Promise<string> {
  const { rows } = await db.app.query(
    "select post_stock($1, $2, $3, $4, $5, $6) as doc_no",
    [
      options.user ?? staff,
      kind,
      options.party ?? null,
      options.note ?? null,
      JSON.stringify(lines),
      options.key ?? randomUUID(),
    ],
  );
  return rows[0].doc_no;
}

async function product(values: Record<string, unknown> = {}): Promise<string> {
  const all = { category_id: 2, name: "ทดสอบ", code: "", ...values };
  const keys = Object.keys(all);
  const { rows } = await db.app.query(
    `insert into products (${keys.join(",")}) values (${keys.map((_, i) => `$${i + 1}`).join(",")}) returning id`,
    Object.values(all),
  );
  return rows[0].id;
}

async function onHand(id: string): Promise<Record<string, number>> {
  const { rows } = await db.app.query(
    "select coalesce(expiry_date::text, '-') as expiry, qty from balances where product_id = $1 and qty > 0",
    [id],
  );
  return Object.fromEntries(rows.map((row) => [row.expiry, row.qty]));
}

function daysFromToday(days: number): string {
  return new Date(Date.now() + 7 * 3_600_000 + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

async function user(username: string, role: string): Promise<string> {
  const { rows } = await db.app.query(
    "insert into app_users (username, full_name, role, password_hash) values ($1, $1, $2, 'x') returning id",
    [username, role],
  );
  return rows[0].id;
}

beforeAll(async () => {
  db = await createTestDatabase();
  admin = await user("admin", "admin");
  staff = await user("staff", "staff");
}, 30_000);

afterAll(async () => {
  await db.close();
});

describe("categories", () => {
  it("has the seven headings of the company, only milk in cartons and packs", async () => {
    const { rows } = await db.app.query(
      "select name, uses_packs from categories order by id",
    );
    expect(rows.map((row) => row.name)).toEqual([
      "Product Complaints",
      "Premium Toy",
      "Box.Envelope",
      "Premium Gift",
      "Welcome Set",
      "Marketing Activity",
      "Brochure.Leaflet",
    ]);
    expect(rows.filter((row) => row.uses_packs)).toHaveLength(1);
    expect(rows[0].uses_packs).toBe(true);
  });
});

describe("products", () => {
  it("makes the next code of the category when none is typed", async () => {
    const first = await product({ category_id: 7 });
    const second = await product({ category_id: 7 });
    const { rows } = await db.app.query(
      "select code from products where id = any($1) order by code",
      [[first, second]],
    );
    expect(rows.map((row) => row.code)).toEqual(["BRO-0001", "BRO-0002"]);
  });

  it("skips an automatic code that somebody already typed", async () => {
    await product({ category_id: 5, code: "SET-0001" });
    const id = await product({ category_id: 5 });
    const { rows } = await db.app.query(
      "select code from products where id = $1",
      [id],
    );
    expect(rows[0].code).toBe("SET-0002");
  });

  it("refuses cartons outside the milk category", async () => {
    await expect(product({ pieces_per_carton: 12 })).rejects.toThrow(
      "PACKS_NOT_ALLOWED",
    );
  });

  it("never lets one scanned value mean two products", async () => {
    await product({ code: "DUP-1", barcode: "885000000001" });
    await expect(product({ code: "885000000001" })).rejects.toThrow(
      "CODE_TAKEN",
    );
    await expect(product({ code: "X-1", barcode: "DUP-1" })).rejects.toThrow(
      "CODE_TAKEN",
    );
    await expect(product({ code: "DUP-1" })).rejects.toThrow(/unique/);
  });

  it("does not close, or change the expiry rule of, a product with stock", async () => {
    const id = await product();
    await post("in", [{ product_id: id, unit: "piece", qty: 1 }]);
    await expect(
      db.app.query("update products set is_active = false where id = $1", [id]),
    ).rejects.toThrow("HAS_STOCK_CLOSE");
    await expect(
      db.app.query("update products set tracks_expiry = true where id = $1", [
        id,
      ]),
    ).rejects.toThrow("HAS_STOCK");
  });
});

describe("goods in and out", () => {
  it("counts cartons, packs and pieces together in pieces", async () => {
    const id = await product({
      category_id: 1,
      pieces_per_pack: 6,
      pieces_per_carton: 24,
    });
    await post("in", [
      { product_id: id, unit: "carton", qty: 2 },
      { product_id: id, unit: "pack", qty: 3 },
      { product_id: id, unit: "piece", qty: 5 },
    ]);
    expect(await onHand(id)).toEqual({ "-": 2 * 24 + 3 * 6 + 5 });
    await post("out", [{ product_id: id, unit: "pack", qty: 1 }]);
    expect(await onHand(id)).toEqual({ "-": 65 });
  });

  it("refuses a unit the product has no size for", async () => {
    const id = await product({ category_id: 1, pieces_per_carton: 24 });
    await expect(
      post("in", [{ product_id: id, unit: "pack", qty: 1 }]),
    ).rejects.toThrow("UNIT_NOT_SET");
  });

  it("never goes below zero, and then changes nothing at all", async () => {
    const a = await product();
    const b = await product();
    await post("in", [{ product_id: a, unit: "piece", qty: 10 }]);
    await expect(
      post("out", [
        { product_id: a, unit: "piece", qty: 4 },
        { product_id: b, unit: "piece", qty: 1 },
      ]),
    ).rejects.toMatchObject({
      message: "NOT_ENOUGH",
      detail: expect.stringContaining('"line": 2'),
    });
    expect(await onHand(a)).toEqual({ "-": 10 });
  });

  it.each([0, -1, 1.5, 20_000_000])("refuses the quantity %s", async (qty) => {
    const id = await product();
    await expect(
      post("in", [{ product_id: id, unit: "piece", qty }]),
    ).rejects.toThrow();
    expect(await onHand(id)).toEqual({});
  });

  it("posts one press of the button once", async () => {
    const id = await product();
    const key = randomUUID();
    const lines = [{ product_id: id, unit: "piece", qty: 7 }];
    const first = await post("in", lines, { key });
    expect(await post("in", lines, { key })).toBe(first);
    expect(await onHand(id)).toEqual({ "-": 7 });
    await expect(
      post("in", [{ product_id: id, unit: "piece", qty: 8 }], { key }),
    ).rejects.toThrow("KEY_REUSED");
  });

  it("keeps the numbers right when many people take the same goods at once", async () => {
    const id = await product();
    await post("in", [{ product_id: id, unit: "piece", qty: 50 }]);
    const results = await Promise.allSettled(
      Array.from({ length: 20 }, () =>
        post("out", [{ product_id: id, unit: "piece", qty: 4 }]),
      ),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(12);
    expect(await onHand(id)).toEqual({ "-": 2 });
    const { rows } = await db.app.query(
      "select sum(qty)::int as total, min(balance_after) as lowest from movements where product_id = $1",
      [id],
    );
    expect(rows[0]).toEqual({ total: 2, lowest: 2 });
  });

  it("numbers the documents of a day 001, 002, …", async () => {
    const id = await product();
    const first = await post("in", [{ product_id: id, unit: "piece", qty: 1 }]);
    const second = await post("in", [
      { product_id: id, unit: "piece", qty: 1 },
    ]);
    expect(first).toMatch(/^IN-\d{8}-\d{3}$/);
    expect(Number(second.slice(-3))).toBe(Number(first.slice(-3)) + 1);
  });
});

describe("expiry dates", () => {
  async function milk() {
    const id = await product({ category_id: 1, tracks_expiry: true });
    await post("in", [
      { product_id: id, unit: "piece", qty: 5, expiry: daysFromToday(60) },
      { product_id: id, unit: "piece", qty: 5, expiry: daysFromToday(10) },
      { product_id: id, unit: "piece", qty: 5, expiry: daysFromToday(-1) },
    ]);
    return id;
  }

  it("needs a date for goods in", async () => {
    const id = await product({ category_id: 1, tracks_expiry: true });
    await expect(
      post("in", [{ product_id: id, unit: "piece", qty: 1 }]),
    ).rejects.toThrow("EXPIRY_REQUIRED");
  });

  it("takes what expires first and never expired goods by itself", async () => {
    const id = await milk();
    await post("out", [{ product_id: id, unit: "piece", qty: 7 }]);
    expect(await onHand(id)).toEqual({
      [daysFromToday(-1)]: 5,
      [daysFromToday(60)]: 3,
    });
    await expect(
      post("out", [{ product_id: id, unit: "piece", qty: 4 }]),
    ).rejects.toMatchObject({
      message: "NOT_ENOUGH",
      detail: expect.stringContaining('"expired": 5'),
    });
  });

  it("takes expired goods out when their date is named", async () => {
    const id = await milk();
    await post("out", [
      { product_id: id, unit: "piece", qty: 5, expiry: daysFromToday(-1) },
    ]);
    expect(await onHand(id)).toEqual({
      [daysFromToday(10)]: 5,
      [daysFromToday(60)]: 5,
    });
  });
});

describe("corrections", () => {
  it("sets the counted number, by an admin, with a reason", async () => {
    const id = await product();
    await post("in", [{ product_id: id, unit: "piece", qty: 10 }]);
    const line = { product_id: id, expected: 10, counted: 7 };
    await expect(post("adjust", [line], { note: "นับจริง" })).rejects.toThrow(
      "FORBIDDEN",
    );
    await expect(post("adjust", [line], { user: admin })).rejects.toThrow(
      "NOTE_REQUIRED",
    );
    await post("adjust", [line], { user: admin, note: "นับจริง" });
    expect(await onHand(id)).toEqual({ "-": 7 });
    await expect(
      post("adjust", [{ ...line, expected: 7 }], {
        user: admin,
        note: "นับจริง",
      }),
    ).rejects.toThrow("NO_CHANGE");
  });

  it("refuses a count made before somebody else moved the goods", async () => {
    const id = await product();
    await post("in", [{ product_id: id, unit: "piece", qty: 10 }]);
    await post("out", [{ product_id: id, unit: "piece", qty: 1 }]);
    await expect(
      post("adjust", [{ product_id: id, expected: 10, counted: 10 }], {
        user: admin,
        note: "นับจริง",
      }),
    ).rejects.toThrow("STALE");
  });
});

describe("what the web app cannot do", () => {
  it("cannot change stock around post_stock, or rewrite history", async () => {
    for (const sql of [
      "update balances set qty = 0",
      "insert into balances (product_id, qty) select id, 5 from products limit 1",
      "delete from products",
      "update movements set qty = 1",
      "delete from movements",
      "delete from audit_log",
      "delete from app_users",
      "update categories set name = 'x'",
      "create table x (id int)",
    ]) {
      await expect(db.app.query(sql), sql).rejects.toThrow(/permission denied/);
    }
  });

  it("even the owner cannot rewrite history", async () => {
    await expect(db.owner.query("delete from movements")).rejects.toThrow(
      "APPEND_ONLY",
    );
    await expect(
      db.owner.query("update documents set note = 'x'"),
    ).rejects.toThrow("APPEND_ONLY");
  });

  it("a closed account cannot post, and the last admin cannot be closed", async () => {
    const gone = await user("gone", "staff");
    await db.app.query("update app_users set is_active = false where id = $1", [
      gone,
    ]);
    const id = await product();
    await expect(
      post("in", [{ product_id: id, unit: "piece", qty: 1 }], { user: gone }),
    ).rejects.toThrow("FORBIDDEN");
    await expect(
      db.app.query("update app_users set role = 'staff' where id = $1", [
        admin,
      ]),
    ).rejects.toThrow("LAST_ADMIN");
  });
});

it("balances always equal the sum of the movements", async () => {
  const { rows } = await db.owner.query(`
    select p.code from products p
      left join (select product_id, sum(qty) q from balances group by 1) b on b.product_id = p.id
      left join (select product_id, sum(qty) q from movements group by 1) m on m.product_id = p.id
     where coalesce(b.q, 0) <> coalesce(m.q, 0)`);
  expect(rows).toEqual([]);
});
