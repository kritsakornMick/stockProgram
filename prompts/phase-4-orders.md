# Phase 4: Orders, picking, packing, shipping, returns, public tracking, and portal orders

## Role and ground rules
You are a senior full-stack engineer continuing a warehouse fulfillment system. The owner is a Thai beginner. Explain in simple Thai, write code and docs in English, and write the UI in Thai.

Before doing anything:
1. Read `CLAUDE.md`, `PLAN.md`, **`docs/STANDARDS.md`**, **`docs/DESIGN.md` (v2 simple)**, **`docs/REQUIREMENTS.md`**, every `docs/phase-*-report.md` and every `docs/phase-*-review.md`.
2. Run `npm run check`. If it is not green, stop and report.
3. Make a task list. Commit after each task. Work autonomously until DoD.
4. Never read `docs/private/`. Never write the client's name. Never push.

## Why this phase, and deadline
The owner's boss defined the system in **8 categories**, all to be shown at the demo on **20 Oct 2026**. This phase covers category 4 (orders, picking, packing) and category 5 (shipping and public tracking), plus returns (category 2) and portal orders (category 6).
- **Time box:** finish by **13 Oct 2026**.
- **If time is short,** defer in this order:
  1. batch pick lists;
  2. import orders;
  3. the SLA report chart.
- **Never defer:** oversell protection, RLS, tests, or the public tracking privacy rules.

## Base design
Use **`prompts/drafts/phase-4-orders.md`** as the detailed spec for:
- sections A1–A3 (tables, RPCs, serials in orders, reports);
- section C (pages);
- section D (tests).

Also use **`prompts/drafts/phase-5-portal.md`** for:
- A2 (public tracking, rate limits);
- B2 (tracking pages);
- the order and return parts of B1 (portal);
- the matching tests.

**Apply the changes below.** Where the drafts disagree with this file, **this file wins**.

## Changes to the drafts (owner decisions and the current code)
1. **No photos this phase.**
   - Skip R2, photo upload, `order_photos`, `register_order_photo`, `delete_order_photo` and `r2_orphans`, plus their pages and tests. They move to Phase 6.
   - Do not add `require_pack_photo`. Packing requires only that every line is fully picked.
2. **Picking uses the existing FEFO logic.**
   - Reuse the Phase 2 FEFO allocation (`private.fefo_allocate` / the logic behind `suggest_fefo`) to suggest locations and lots on the pick screen.
   - Expired lots are never suggested.
   - A non-FEFO lot needs a reason. This is the same rule as for issues, compared per lot.
3. **Money on orders.**
   - `pick` movements get the same `unit_price` / `revenue` snapshot as `issue` movements in Phase 3b. The price comes from the order line: `order_items.unit_price`, defaulting to `products.selling_price`, and 0 is allowed.
   - Cost flows through `apply_movement` as today.
   - `unpick` and `return` movements carry a **negative revenue** at the original line price, so sales reports stay correct.
   - Update `report_sales_by_product`, `report_sales_daily` and the portal sales function so they count `issue + pick − unpick − return`.
4. **Navigation stays 6 items (F10).**
   - **"เบิก/ขาย"** becomes a hub with three tabs:
     - **"ออเดอร์"** (default);
     - **"ใบเบิก (ส่งเป็นชุด)"**: the existing outbound issues;
     - **"แพ็ก/ส่ง"**: the packing station and the shipping scan.
   - **"รับสินค้า"** gains a **"รับคืน"** tab for returns.
   - The header quick actions stay as they are. Add **"+ ออเดอร์"** under the "เบิก/ขาย" hub's primary action.
5. **Carriers.**
   - Offer this list in `src/lib/carriers.ts`: Flash Express, J&T Express, Kerry Express (KEX), ไปรษณีย์ไทย (EMS/ลงทะเบียน), Shopee Express (SPX), Ninja Van, Best Express, Lalamove, รถบริษัท (own vehicle) and อื่นๆ (free text).
   - Each carrier has an optional public tracking URL template.
6. **Tracking secret.**
   - Generate `TRACKING_IP_HMAC_SECRET` yourself with `node -e` and Node `crypto.randomBytes(32)`.
   - Append it to `.env.local` and `.env.example` (the example gets a placeholder only).
   - Never print it. Add it to the env validation.
7. **Dashboard (v2).**
   - Keep the 4 KPI cards.
   - Add order items to the **"ต้องดำเนินการ"** list: overdue orders, orders waiting to be picked, and packed orders not yet shipped.
   - Add an order-status strip (new / picking / packed / shipped today) under the KPIs.
   - Live updates through the `orders` realtime subscription.
8. **Portal (v2 simple).**
   - Add a tab **"ออเดอร์"** with:
     - a list with live status;
     - a detail page with the timeline, items, carrier and tracking number;
     - a copyable public tracking link.
   - Add a tab **"รับคืน"**.
   - Another customer's id must return a 404.
9. **Demo seed.**
   - Extend `seed:dev` and `demo:prepare` with BRAND-DEMO and SHOP-A orders in every status, including one overdue order and one returned order.
   - `demo:prepare` creates one fresh pending order to pick live in the demo.
   - Use no real names. Recipients are fictional and use masked-looking data.
10. **SLA.** Keep `compute_sla_due` (14:00 Bangkok cutoff) from the draft.

## Task 0: Phase 3b review follow-ups and the portability pack (one commit each)
1. Read `docs/phase-3b-review.md`. Fix **MINOR-1** (server-side timing in the import tests) and **MINOR-2**: run `realtime.spec.ts:116` with `--repeat-each=10` and a trace on failure, find the cause, and fix it.
2. **Portability pack.** Owner decision: later the system may move to **plain PostgreSQL on a Thai VPS**, with a partial rewrite if needed.
   - **`docs/portability.md`.** Write it in English, with a Thai summary. It contains:
     - every Supabase-specific touchpoint, with file paths;
     - the replacement for each touchpoint:
       - an `auth.uid()`/`auth.jwt()` shim that reads per-request GUCs;
       - Better Auth or Auth.js, migrating the bcrypt hashes and TOTP secrets;
       - Drizzle or pg instead of PostgREST;
       - LISTEN/NOTIFY + SSE behind `useLiveQuery`;
       - grants that replace anon, authenticated and service_role;
     - an effort estimate;
     - a cutover plan.
   - **`npm run db:backup`.** Use `pg_dump` of the public and auth schemas into a timestamped file in a gitignored `backups/` folder, behind the dev guard.
   - **`npm run db:restore -- <file> --target <url>`.** It refuses to restore into the dev project ref. Test it once against a local `supabase start` if Docker is available. If not, document the manual test.
   - **DB size meter on `/admin/settings`.** Show `pg_database_size` against 500 MB (the free-tier limit), with a warning from 70%. Use an admin-only RPC.
   - **`docs/STANDARDS.md`.** Add a "Proposed, not yet enforced" rule: features use the DB only through `src/lib/db/*` and auth only through `src/lib/auth.ts`. New code in this phase follows it where practical.
3. Commit the reviewer's pending files, if any, as `docs: phase 4 prompt`. These are this prompt and `prompts/README.md`.

## Definition of Done
- `npm run check` passes.
- `npm run test:conc` passes 3 times in a row. This includes the draft's order oversell tests: 20 parallel orders against an available quantity of 10 means exactly 10 succeed.
- `npm run test:e2e` passes twice in a row, and `npm run test:e2e:prod` passes.
  - Close heavy apps before running. The reviewer saw a game slow the timing tests.
- Supabase advisors show no new security errors.
- Screenshots, desktop and Pixel 7, go in `docs/screenshots/phase-4/`:
  - the orders hub;
  - the order detail page;
  - the pick screen, including a wrong-product scan;
  - the packing station;
  - the shipping scan;
  - returns;
  - public tracking: a valid code, an invalid code, and the rate-limited state;
  - portal orders.
- Isolation proof: a table in the report showing, for every new customer-reachable table or function, which test proves that cross-customer access is denied.
- `docs/REQUIREMENTS.md` statuses are updated.
- `docs/DEMO.md` gains a 3-minute "order → pick (wrong scan beeps) → pack → ship → customer sees it live + public tracking" segment, and the whole demo still fits in 12–15 minutes.
- `docs/phase-4-report.md` contains:
  - deviations;
  - deferred items;
  - Thai owner notes, including what to say about photos and mail-out coming in Phase 6.
