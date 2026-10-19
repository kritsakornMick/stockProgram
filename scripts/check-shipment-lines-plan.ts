import "./lib/load-env";
import { readFileSync } from "node:fs";
import { connectDb } from "./lib/db";
import { assertDevEnvironment } from "./lib/guard";

// Explain the actual report SELECT, not a Function Scan hiding its inner plan. All fixtures and
// helper-setting changes are rolled back, even on failure; no owner's records are altered.
async function main() {
  assertDevEnvironment();
  if (process.env.SUPABASE_DEV_PROJECT_REF !== "prwxwecmfoudzkxdnqll")
    throw new Error("Unexpected dev project");
  const db = await connectDb();
  try {
    await db.query("begin");
    await db.query("set local statement_timeout = '120s'");
    await db.query(readFileSync("supabase/tests/_helpers.sql", "utf8"));
    await db.query(`
      create temporary table plan_fixture as select tests.make_customer() as customer, tests.make_warehouse() as warehouse, tests.create_user('staff') as actor;
      alter table plan_fixture add column product uuid;
      alter table plan_fixture add column location uuid;
      update plan_fixture set product = tests.make_product(customer, 'PLAN-GAPS'), location = tests.make_location(warehouse, 'PLAN-GAPS');
      select tests.set_tracking(product, true, true, false) from plan_fixture;
      create temporary table plan_lots(id uuid);
      with added as (
        insert into public.lots(product_id,lot_no,expiry_date) select product,'PLAN-L1',current_date+30 from plan_fixture returning id
      ) insert into plan_lots select id from added;
    `);
    await db.query(`
      insert into public.inbound_receipts(receipt_no,customer_id,warehouse_id,created_by)
        select 'PLAN-GAPS-'||gen_random_uuid(),customer,warehouse,actor from plan_fixture;
      select tests.seed_movement(product,location,l.id,10000,'receive',now(),'inbound_receipt',r.id,actor)
        from plan_fixture f cross join plan_lots l join public.inbound_receipts r on r.customer_id=f.customer;
      insert into public.outbound_issues(issue_no,customer_id,warehouse_id,created_by,recipient_name,recipient_address,created_at,delivery_status,status,closed_at,closed_by)
        select 'PLAN-GAPS-'||gen_random_uuid(),customer,warehouse,actor,'ผู้รับทดสอบแผน','1 ถนนทดสอบ',now()-g*interval '1 minute','pending','closed',now(),actor
          from plan_fixture cross join generate_series(1,5000) g;
      select tests.seed_movement(f.product,f.location,l.id,-1,'issue',i.created_at,'outbound_issue',i.id,f.actor)
        from plan_fixture f cross join plan_lots l join public.outbound_issues i on i.customer_id=f.customer cross join generate_series(1,2);
      analyze public.outbound_issues;
      analyze public.stock_movements;
    `);
    const fixture = (
      await db.query<{ customer: string }>("select customer from plan_fixture")
    ).rows[0]!;
    const migration = readFileSync(
      "supabase/migrations/20261019090001_report_gaps.sql",
      "utf8",
    );
    const source = migration
      .split("create function private.shipment_line_rows(")[1]
      ?.split("  return query\n")[1]
      ?.split("\nend;\n$$;")[0];
    if (!source) throw new Error("Report query not found");
    const replacements: Record<string, string> = {
      p_customer_id: "$1::uuid",
      p_from: "null::date",
      p_to: "null::date",
      p_cursor: "null::text",
      p_limit: "200",
      v_status: "null::text",
      v_start: "null::timestamptz",
      v_end: "null::timestamptz",
      v_time: "null::timestamptz",
      v_issue: "null::uuid",
      v_movement: "null::bigint",
      v_pattern: "null::text",
    };
    let sql = source;
    for (const [key, value] of Object.entries(replacements))
      sql = sql.replace(new RegExp(`\\b${key}\\b`, "g"), value);
    const result = await db.query(
      `explain (analyze, buffers, format json) ${sql}`,
      [fixture.customer],
    );
    const plan = result.rows[0]["QUERY PLAN"][0] as {
      Plan: unknown;
      "Execution Time": number;
    };
    const indexes = new Set<string>();
    function visit(value: unknown) {
      if (!value || typeof value !== "object") return;
      const node = value as Record<string, unknown>;
      if (typeof node["Index Name"] === "string")
        indexes.add(node["Index Name"]);
      for (const nested of Object.values(node))
        if (Array.isArray(nested)) nested.forEach(visit);
        else if (nested && typeof nested === "object") visit(nested);
    }
    visit(plan.Plan);
    if (
      !indexes.has("stock_shipment_allocations_idx") ||
      !indexes.has("stock_receipt_product_lot_idx")
    )
      throw new Error("Report ledger lookups did not use their indexes");
    console.log(
      `PASS report EXPLAIN: 5,000 invented shipments, 10,000 allocations; ${plan["Execution Time"].toFixed(2)} ms`,
    );
    console.log(`Indexes used: ${[...indexes].sort().join(", ")}`);
  } finally {
    try {
      await db.query("rollback");
    } finally {
      await db.end();
    }
  }
}
main().catch((cause: unknown) => {
  console.error(
    "FAIL report EXPLAIN (fixture/plan check failed; credentials omitted)",
  );
  if (cause instanceof Error) {
    let reason = cause.message;
    for (const [key,value] of Object.entries(process.env)) if(value && /SECRET|PASSWORD|KEY|DB_URL/.test(key)) reason=reason.split(value).join("[REDACTED]");
    console.error(reason.replace(/postgres(?:ql)?:\/\/\S+/g,"[REDACTED CONNECTION]"));
  }
  process.exitCode = 1;
});
