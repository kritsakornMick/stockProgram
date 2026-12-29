import "server-only";

import { query } from "@/lib/db";
import type { Kind } from "@/lib/kinds";

// Everything the screens and the Excel files read. Days are Bangkok days.

const TODAY = "(now() at time zone 'Asia/Bangkok')::date";
export const EXPIRY_WARNING_DAYS = 60;

export type Category = {
  id: number;
  name: string;
  description: string;
  usesPacks: boolean;
  tracksExpiry: boolean;
};

export function listCategories(): Promise<Category[]> {
  return query<Category>(
    `select id, name, description, uses_packs as "usesPacks", tracks_expiry as "tracksExpiry"
       from categories order by id`,
  );
}

export type Balance = { expiry: string | null; qty: number };

export type ProductRow = {
  id: string;
  code: string;
  name: string;
  barcode: string | null;
  categoryId: number;
  categoryName: string;
  piecesPerPack: number | null;
  piecesPerCarton: number | null;
  tracksExpiry: boolean;
  lowStockAt: number;
  note: string | null;
  imageFile: string | null;
  isActive: boolean;
  qty: number;
  // The earliest date among the goods on hand (it can be in the past), and how much is past it.
  nextExpiry: string | null;
  expiredQty: number;
  expiresSoon: boolean;
};

const PRODUCT = `
  select p.id, p.code, p.name, p.barcode, p.category_id as "categoryId", c.name as "categoryName",
         p.pieces_per_pack as "piecesPerPack", p.pieces_per_carton as "piecesPerCarton",
         p.tracks_expiry as "tracksExpiry", p.low_stock_at as "lowStockAt", p.note,
         p.image_file as "imageFile", p.is_active as "isActive",
         b.qty, b.next_expiry as "nextExpiry", b.expired as "expiredQty",
         coalesce(b.next_expiry <= ${TODAY} + ${EXPIRY_WARNING_DAYS}, false) as "expiresSoon"
    from products p
    join categories c on c.id = p.category_id
    cross join lateral (
      select coalesce(sum(qty), 0)::int as qty,
             min(expiry_date) filter (where qty > 0) as next_expiry,
             coalesce(sum(qty) filter (where expiry_date < ${TODAY}), 0)::int as expired
        from balances where product_id = p.id
    ) b`;

export type ProductFilter = {
  q?: string;
  categoryId?: number | null;
  // "low": at or under its warning number. "expiry": something expired or expires soon.
  status?: "low" | "expiry" | "closed" | null;
};

function productWhere(filter: ProductFilter): {
  where: string;
  values: unknown[];
} {
  const values: unknown[] = [];
  const parts = [
    filter.status === "closed" ? "not p.is_active" : "p.is_active",
  ];
  if (filter.categoryId) {
    values.push(filter.categoryId);
    parts.push(`p.category_id = $${values.length}`);
  }
  if (filter.q) {
    // Position of the text, not LIKE: % and _ in a code mean themselves.
    values.push(filter.q.toLowerCase());
    const at = `$${values.length}`;
    parts.push(
      `(strpos(lower(p.code), ${at}) > 0 or strpos(lower(p.name), ${at}) > 0 or strpos(lower(coalesce(p.barcode, '')), ${at}) > 0)`,
    );
  }
  if (filter.status === "low") {
    parts.push("p.low_stock_at > 0 and b.qty <= p.low_stock_at");
  }
  if (filter.status === "expiry") {
    parts.push(`b.next_expiry <= ${TODAY} + ${EXPIRY_WARNING_DAYS}`);
  }
  return { where: parts.join(" and "), values };
}

export async function listProducts(
  filter: ProductFilter,
  page?: { size: number; number: number },
): Promise<ProductRow[]> {
  const { where, values } = productWhere(filter);
  let limit = "";
  if (page) {
    // One row more than the page, to know whether there is a next one.
    values.push(page.size + 1, page.size * (page.number - 1));
    limit = `limit $${values.length - 1} offset $${values.length}`;
  }
  return query<ProductRow>(
    `${PRODUCT} where ${where} order by p.category_id, p.code ${limit}`,
    values,
  );
}

export async function getProduct(id: string): Promise<ProductRow | null> {
  const [row] = await query<ProductRow>(`${PRODUCT} where p.id = $1`, [id]);
  return row ?? null;
}

export function getBalances(productId: string): Promise<Balance[]> {
  return query<Balance>(
    `select expiry_date as expiry, qty from balances
      where product_id = $1 and qty > 0 order by expiry_date nulls first`,
    [productId],
  );
}

// A product with what is on hand per expiry date: what the receive and take-out screens need.
export type PickedProduct = Pick<
  ProductRow,
  | "id"
  | "code"
  | "name"
  | "categoryName"
  | "piecesPerPack"
  | "piecesPerCarton"
  | "tracksExpiry"
  | "imageFile"
  | "qty"
> & { balances: Balance[] };

async function withBalances(rows: ProductRow[]): Promise<PickedProduct[]> {
  if (rows.length === 0) return [];
  const balances = await query<Balance & { productId: string }>(
    `select product_id as "productId", expiry_date as expiry, qty from balances
      where product_id = any($1) and qty > 0 order by expiry_date nulls first`,
    [rows.map((row) => row.id)],
  );
  return rows.map((row) => ({
    id: row.id,
    code: row.code,
    name: row.name,
    categoryName: row.categoryName,
    piecesPerPack: row.piecesPerPack,
    piecesPerCarton: row.piecesPerCarton,
    tracksExpiry: row.tracksExpiry,
    imageFile: row.imageFile,
    qty: row.qty,
    balances: balances
      .filter((balance) => balance.productId === row.id)
      .map(({ expiry, qty }) => ({ expiry, qty })),
  }));
}

export async function pickProducts(
  q: string,
  categoryId: number | null,
  limit: number,
): Promise<PickedProduct[]> {
  return withBalances(
    await listProducts({ q, categoryId }, { size: limit - 1, number: 1 }),
  );
}

export async function pickByCode(code: string): Promise<PickedProduct | null> {
  const rows = await query<ProductRow>(
    `${PRODUCT} where p.is_active and (p.code = $1 or p.barcode = $1)`,
    [code],
  );
  return (await withBalances(rows))[0] ?? null;
}

export async function pickById(id: string): Promise<PickedProduct | null> {
  const rows = await query<ProductRow>(
    `${PRODUCT} where p.is_active and p.id = $1`,
    [id],
  );
  return (await withBalances(rows))[0] ?? null;
}

// ---------------------------------------------------------------------------------------------
// History
// ---------------------------------------------------------------------------------------------
export type MovementRow = {
  id: number;
  at: string;
  docNo: string;
  kind: Kind;
  party: string | null;
  note: string | null;
  by: string;
  productId: string;
  code: string;
  name: string;
  categoryName: string;
  piecesPerPack: number | null;
  piecesPerCarton: number | null;
  expiry: string | null;
  qty: number;
  balanceAfter: number;
};

const MOVEMENT = `
  select m.id, m.created_at as at, d.doc_no as "docNo", d.kind, d.party, d.note, u.full_name as by,
         p.id as "productId", p.code, p.name, c.name as "categoryName",
         p.pieces_per_pack as "piecesPerPack", p.pieces_per_carton as "piecesPerCarton",
         m.expiry_date as expiry, m.qty, m.balance_after as "balanceAfter"
    from movements m
    join documents d on d.id = m.document_id
    join app_users u on u.id = d.created_by
    join products p on p.id = m.product_id
    join categories c on c.id = p.category_id`;

export type HistoryFilter = {
  from: string;
  to: string;
  kind?: Kind | null;
  categoryId?: number | null;
  q?: string;
};

export async function listMovements(
  filter: HistoryFilter,
  page?: { size: number; number: number },
  max = 50_001,
): Promise<MovementRow[]> {
  const values: unknown[] = [filter.from, filter.to];
  const parts = [
    "m.created_at >= ($1::date::timestamp at time zone 'Asia/Bangkok')",
    "m.created_at < (($2::date + 1)::timestamp at time zone 'Asia/Bangkok')",
  ];
  if (filter.kind) {
    values.push(filter.kind);
    parts.push(`d.kind = $${values.length}`);
  }
  if (filter.categoryId) {
    values.push(filter.categoryId);
    parts.push(`p.category_id = $${values.length}`);
  }
  if (filter.q) {
    values.push(filter.q.toLowerCase());
    const at = `$${values.length}`;
    parts.push(
      `(strpos(lower(p.code), ${at}) > 0 or strpos(lower(p.name), ${at}) > 0 or strpos(lower(d.doc_no), ${at}) > 0 or strpos(lower(coalesce(d.party, '')), ${at}) > 0)`,
    );
  }
  values.push(
    page ? page.size + 1 : max,
    page ? page.size * (page.number - 1) : 0,
  );
  return query<MovementRow>(
    `${MOVEMENT} where ${parts.join(" and ")}
      order by m.id desc limit $${values.length - 1} offset $${values.length}`,
    values,
  );
}

export function productMovements(
  productId: string,
  limit: number,
): Promise<MovementRow[]> {
  return query<MovementRow>(
    `${MOVEMENT} where m.product_id = $1 order by m.id desc limit $2`,
    [productId, limit],
  );
}

export function documentMovements(docNo: string): Promise<MovementRow[]> {
  return query<MovementRow>(`${MOVEMENT} where d.doc_no = $1 order by m.id`, [
    docNo,
  ]);
}

export type DocumentRow = {
  docNo: string;
  kind: Kind;
  at: string;
  party: string | null;
  by: string;
  products: number;
  pieces: number;
};

export function recentDocuments(limit: number): Promise<DocumentRow[]> {
  return query<DocumentRow>(
    `select d.doc_no as "docNo", d.kind, d.created_at as at, d.party, u.full_name as by,
            m.products, m.pieces
       from documents d
       join app_users u on u.id = d.created_by
       cross join lateral (
         select count(distinct product_id)::int as products, coalesce(sum(qty), 0)::int as pieces
           from movements where document_id = d.id
       ) m
      order by d.created_at desc, d.doc_no desc limit $1`,
    [limit],
  );
}

// ---------------------------------------------------------------------------------------------
// Summary of a period, and the home page
// ---------------------------------------------------------------------------------------------
export type SummaryRow = {
  id: string;
  code: string;
  name: string;
  categoryName: string;
  piecesPerPack: number | null;
  piecesPerCarton: number | null;
  opening: number;
  received: number;
  issued: number;
  adjusted: number;
  closing: number;
};

export function periodSummary(filter: {
  from: string;
  to: string;
  categoryId?: number | null;
}): Promise<SummaryRow[]> {
  return query<SummaryRow>(
    `with period as (
       select ($1::date::timestamp at time zone 'Asia/Bangkok') as starts,
              (($2::date + 1)::timestamp at time zone 'Asia/Bangkok') as ends
     )
     select p.id, p.code, p.name, c.name as "categoryName",
            p.pieces_per_pack as "piecesPerPack", p.pieces_per_carton as "piecesPerCarton",
            coalesce(sum(m.qty) filter (where m.created_at < starts), 0)::int as opening,
            coalesce(sum(m.qty) filter (where m.created_at >= starts and d.kind = 'in'), 0)::int as received,
            coalesce(-sum(m.qty) filter (where m.created_at >= starts and d.kind = 'out'), 0)::int as issued,
            coalesce(sum(m.qty) filter (where m.created_at >= starts and d.kind = 'adjust'), 0)::int as adjusted,
            coalesce(sum(m.qty), 0)::int as closing
       from period cross join products p
       join categories c on c.id = p.category_id
       left join movements m on m.product_id = p.id and m.created_at < ends
       left join documents d on d.id = m.document_id
      where ($3::smallint is null or p.category_id = $3)
      group by p.id, c.name
     having p.is_active or count(m.id) > 0
      order by p.category_id, p.code`,
    [filter.from, filter.to, filter.categoryId ?? null],
  );
}

export type CategoryTotal = Category & { products: number; pieces: number };

export function categoryTotals(): Promise<CategoryTotal[]> {
  return query<CategoryTotal>(
    `select c.id, c.name, c.description, c.uses_packs as "usesPacks", c.tracks_expiry as "tracksExpiry",
            count(p.id)::int as products, coalesce(sum(b.qty), 0)::int as pieces
       from categories c
       left join products p on p.category_id = c.id and p.is_active
       left join (select product_id, sum(qty) as qty from balances group by product_id) b
              on b.product_id = p.id
      group by c.id order by c.id`,
  );
}

export type ExpiringRow = {
  productId: string;
  code: string;
  name: string;
  piecesPerPack: number | null;
  piecesPerCarton: number | null;
  expiry: string;
  qty: number;
  expired: boolean;
};

export function expiringGoods(limit: number): Promise<ExpiringRow[]> {
  return query<ExpiringRow>(
    `select p.id as "productId", p.code, p.name, p.pieces_per_pack as "piecesPerPack",
            p.pieces_per_carton as "piecesPerCarton", b.expiry_date as expiry, b.qty,
            b.expiry_date < ${TODAY} as expired
       from balances b join products p on p.id = b.product_id
      where b.qty > 0 and b.expiry_date <= ${TODAY} + ${EXPIRY_WARNING_DAYS}
      order by b.expiry_date, p.code limit $1`,
    [limit],
  );
}

// ---------------------------------------------------------------------------------------------
// People
// ---------------------------------------------------------------------------------------------
export type UserRow = {
  id: string;
  username: string;
  fullName: string;
  role: "admin" | "staff";
  isActive: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
};

export function listUsers(): Promise<UserRow[]> {
  return query<UserRow>(
    `select id, username, full_name as "fullName", role, is_active as "isActive",
            must_change_password as "mustChangePassword", last_login_at as "lastLoginAt"
       from app_users order by is_active desc, username`,
  );
}

export type AuditRow = {
  id: number;
  at: string;
  by: string | null;
  action: string;
  summary: string;
};

export function listAudit(limit: number): Promise<AuditRow[]> {
  return query<AuditRow>(
    `select a.id, a.at, u.full_name as by, a.action, a.summary
       from audit_log a left join app_users u on u.id = a.user_id
      order by a.id desc limit $1`,
    [limit],
  );
}
