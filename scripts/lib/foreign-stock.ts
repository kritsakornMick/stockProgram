// Safety check for test clean-up (Phase 2 review MINOR-3). The clean-up of test warehouses runs with
// triggers switched off, so it would also delete the ledger rows of a real product that someone
// moved into a test warehouse. Before deleting anything, this finds such rows. The callers raise
// an error instead of deleting when it returns a non-empty list.

export type Queryable = {
  query: (
    text: string,
    values?: unknown[],
  ) => Promise<{ rows: Record<string, unknown>[] }>;
};

// `warehousesSql` and `productsSql` are SQL fragments that select a column of ids ("select id
// from ..."); they may use the placeholders in `values`. Returns "<sku> in <location>" lines for
// every product outside `productsSql` that has stock levels or movements in those warehouses.
export async function findForeignStock(
  db: Queryable,
  warehousesSql: string,
  productsSql: string,
  values: unknown[] = [],
): Promise<string[]> {
  const result = await db.query(
    `select distinct p.sku || ' in ' || loc.code as found
       from (
         select product_id, location_id from public.stock_levels
         union
         select product_id, location_id from public.stock_movements
       ) x
       join public.locations loc on loc.id = x.location_id
       join public.products p on p.id = x.product_id
      where loc.warehouse_id in (${warehousesSql})
        and x.product_id not in (${productsSql})
      order by 1
      limit 20`,
    values,
  );
  return result.rows.map((row) => String(row.found));
}

export async function assertNoForeignStock(
  db: Queryable,
  warehousesSql: string,
  productsSql: string,
  values: unknown[] = [],
): Promise<void> {
  const found = await findForeignStock(db, warehousesSql, productsSql, values);
  if (found.length > 0) {
    throw new Error(
      `Refusing to delete test warehouses: products that are not test products have stock there (${found.join(", ")}). Move that stock out first.`,
    );
  }
}
