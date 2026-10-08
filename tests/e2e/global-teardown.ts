import { connectDb } from "../../scripts/lib/db";
import { assertNoForeignStock } from "../../scripts/lib/foreign-stock";
import { assertDevEnvironment } from "../../scripts/lib/guard";

// Removes everything the E2E tests created (all of it is named E2E-... or e2e-...@seed.example.com)
// so the dev database does not fill up with test records. Only rows with those names are touched.
// The stock ledger is immutable by trigger, so the clean-up runs in one transaction with triggers
// switched off for that transaction only (session_replication_role); the rows deleted are those of
// E2E-... customers, products and warehouses.
export default async function globalTeardown() {
  assertDevEnvironment();
  const db = await connectDb();
  try {
    await db.query("begin");
    await db.query("set local session_replication_role = replica");

    const customers =
      "(select id from public.customers where code like 'E2E-%')";
    const products = `(select id from public.products where sku like 'E2E-%' or customer_id in ${customers})`;
    const warehouses =
      "(select id from public.warehouses where code like 'E2E-%')";

    // The deletes below run with triggers off. Stop if a product that is not an E2E product has
    // stock or history in an E2E warehouse: deleting by location would destroy real history.
    await assertNoForeignStock(
      db,
      "select id from public.warehouses where code like 'E2E-%'",
      "select id from public.products where sku like 'E2E-%' or customer_id in (select id from public.customers where code like 'E2E-%')",
    );

    // Low-stock alerts the tests caused (staff alerts carry the product in the payload).
    await db.query(
      `delete from public.notifications where payload ->> 'sku' like 'E2E-%' or customer_id in ${customers}`,
    );
    await db.query(
      `delete from public.serial_events where serial_id in (select id from public.serials where product_id in ${products})`,
    );
    await db.query(
      `delete from public.serials where product_id in ${products}`,
    );
    await db.query(
      `delete from public.stock_movements where product_id in ${products} or location_id in (select id from public.locations where warehouse_id in ${warehouses})`,
    );
    await db.query(
      `delete from public.cost_revaluations where product_id in ${products}`,
    );
    await db.query(
      `delete from public.cost_pools where product_id in ${products}`,
    );
    await db.query(
      `delete from public.stock_levels where product_id in ${products} or location_id in (select id from public.locations where warehouse_id in ${warehouses})`,
    );
    await db.query(
      `delete from public.inbound_receipt_expected where receipt_id in (select id from public.inbound_receipts where customer_id in ${customers} or warehouse_id in ${warehouses})`,
    );
    await db.query(
      `delete from public.inbound_receipts where customer_id in ${customers} or warehouse_id in ${warehouses}`,
    );
    await db.query(
      `delete from public.outbound_issues where customer_id in ${customers} or warehouse_id in ${warehouses}`,
    );
    await db.query(
      `delete from public.product_uoms where product_id in ${products}`,
    );
    await db.query(`delete from public.lots where product_id in ${products}`);
    await db.query(`delete from public.products where id in ${products}`);
    await db.query(
      `delete from public.locations where warehouse_id in ${warehouses}`,
    );
    await db.query("delete from public.warehouses where code like 'E2E-%'");
    await db.query(`
      delete from public.profiles where id in (select id from auth.users where email like 'e2e-%@seed.example.com')`);
    await db.query(
      "delete from auth.users where email like 'e2e-%@seed.example.com'",
    );
    await db.query("delete from public.customers where code like 'E2E-%'");
    await db.query("commit");
  } catch (error) {
    await db.query("rollback");
    throw error;
  } finally {
    await db.end();
  }
}
