import { connectDb } from "../../scripts/lib/db";
import { assertDevEnvironment } from "../../scripts/lib/guard";

// Removes everything the E2E tests created (all of it is named E2E-... or e2e-...@seed.example.com)
// so the dev database does not fill up with test records. Only rows with those names are touched.
export default async function globalTeardown() {
  assertDevEnvironment();
  const db = await connectDb();
  try {
    await db.query(`
      with test_customers as (select id from public.customers where code like 'E2E-%'),
           test_products as (
             select id from public.products
              where sku like 'E2E-%' or customer_id in (select id from test_customers)
           )
      delete from public.product_uoms where product_id in (select id from test_products)`);
    await db.query(`
      delete from public.lots where product_id in (
        select id from public.products
         where sku like 'E2E-%' or customer_id in (select id from public.customers where code like 'E2E-%'))`);
    await db.query(`
      delete from public.products
       where sku like 'E2E-%' or customer_id in (select id from public.customers where code like 'E2E-%')`);
    await db.query(`
      delete from public.locations where warehouse_id in (select id from public.warehouses where code like 'E2E-%')`);
    await db.query("delete from public.warehouses where code like 'E2E-%'");
    await db.query(`
      delete from public.profiles where id in (select id from auth.users where email like 'e2e-%@seed.example.com')`);
    await db.query(
      "delete from auth.users where email like 'e2e-%@seed.example.com'",
    );
    await db.query("delete from public.customers where code like 'E2E-%'");
  } finally {
    await db.end();
  }
}
