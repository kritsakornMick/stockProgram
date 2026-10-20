import { connectDb } from "../../scripts/lib/db";
import { assertNoForeignStock } from "../../scripts/lib/foreign-stock";
import { assertDevEnvironment } from "../../scripts/lib/guard";
import { restoreFeatureSwitches } from "./feature-switches";

// Removes everything the E2E tests created (all of it is named E2E-... or e2e-...@seed.example.com)
// so the dev database does not fill up with test records. Only rows with those names are touched.
// The stock ledger is immutable by trigger, so the clean-up runs in one transaction with triggers
// switched off for that transaction only (session_replication_role); the rows deleted are those of
// E2E-... customers, products and warehouses.
export default async function globalTeardown() {
  assertDevEnvironment();
  try {
    await removeE2eData();
  } finally {
    // The feature switches global setup turned on go back to the owner's values even when the
    // clean-up failed.
    await restoreFeatureSwitches();
  }
}

async function removeE2eData() {
  const db = await connectDb();
  try {
    await db.query("begin");
    await db.query("set local session_replication_role = replica");

    const customers =
      "(select id from public.customers where code like 'E2E-%')";
    // Consumer fixtures are RPC-only and their access log is immutable. As with the ledger,
    // cleanup touches only the explicitly named E2E brands, with triggers off in this transaction.
    for (const table of [
      "consumer_access_log",
      "consumer_changes",
      "consumer_touches",
      "consumer_tag_links",
      "consumer_import_rows",
      "consumers",
      "consumer_import_batches",
      "consumer_tags",
    ]) {
      await db.query(
        `delete from public.${table} where customer_id in ${customers}`,
      );
    }
    await db.query(
      `delete from private.consumer_member_counters where customer_id in ${customers}`,
    );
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
    // Orders and returns point at the ledger and at serials, so they go first (picks, return lines
    // and returns), and the orders themselves after the serials.
    const orders = `(select id from public.orders where customer_id in ${customers} or warehouse_id in ${warehouses})`;
    await db.query(
      `delete from public.order_pick_serials where order_pick_id in (select op.id from public.order_picks op join public.order_items oi on oi.id = op.order_item_id where oi.order_id in ${orders})`,
    );
    await db.query(
      `delete from public.order_picks where order_item_id in (select id from public.order_items where order_id in ${orders})`,
    );
    await db.query(
      `delete from public.return_items where return_id in (select id from public.returns where customer_id in ${customers} or warehouse_id in ${warehouses})`,
    );
    await db.query(
      `delete from public.returns where customer_id in ${customers} or warehouse_id in ${warehouses}`,
    );
    await db.query(
      `delete from public.serial_events where serial_id in (select id from public.serials where product_id in ${products}) or order_id in ${orders}`,
    );
    await db.query(
      `delete from public.serials where product_id in ${products}`,
    );
    await db.query(
      `delete from public.order_items where order_id in ${orders}`,
    );
    await db.query(`delete from public.orders where id in ${orders}`);
    // Stock counts of the E2E warehouses, and the invoices and rate cards of the E2E customers.
    const counts = `(select id from public.stock_counts where warehouse_id in ${warehouses})`;
    await db.query(
      `delete from public.stock_count_lines where count_id in ${counts}`,
    );
    await db.query(
      `delete from public.stock_count_locations where count_id in ${counts}`,
    );
    await db.query(
      `delete from public.stock_counts where warehouse_id in ${warehouses}`,
    );
    const invoices = `(select id from public.invoices where customer_id in ${customers})`;
    await db.query(
      `delete from public.invoice_lines where invoice_id in ${invoices}`,
    );
    await db.query(
      `delete from public.invoice_adjustments where invoice_id in ${invoices}`,
    );
    await db.query(
      `delete from public.invoices where customer_id in ${customers}`,
    );
    await db.query(
      `delete from public.rate_card_lines where rate_card_id in (select id from public.rate_cards where customer_id in ${customers})`,
    );
    await db.query(
      `delete from public.rate_cards where customer_id in ${customers}`,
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
      `delete from public.shipment_events where issue_id in (select id from public.outbound_issues where customer_id in ${customers} or warehouse_id in ${warehouses})`,
    );
    await db.query(
      `delete from public.shipment_proofs where issue_id in (select id from public.outbound_issues where customer_id in ${customers} or warehouse_id in ${warehouses})`,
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
