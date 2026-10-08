# Phase 3b: product cost and stock value, selling price and sales, barcode linking and scan lookup, simpler UI

**Order of work:**
1. Task 0.
2. Sections A–C: cost.
3. Section D: barcodes and scanning.
4. Section E: selling price and sales.
5. Section F: UI simplification.

Sections D–F are at the end of this file.

## Task 0: Phase 3 review follow-ups (do first, one commit each)
1. Read `docs/phase-3-review.md`.
2. Fix **MINOR-1, MINOR-2, MINOR-3 and MINOR-4** exactly as described there.
3. Commit the reviewer's pending files as `docs: phase 3 review and phase 3b prompt`:
   - `docs/phase-3-review.md`
   - this prompt
   - `prompts/README.md`
4. Check that `git status` lists nothing under `docs/private/`.

**Git note:** the history was rewritten on 2026-10-08 and pushed to `origin` (`https://github.com/Mixmalaew/fulfillment.git`, private).
- Old commit hashes in earlier reports no longer exist, so do not try to look them up.
- **Do not push.** The owner pushes after each review.

## Role and ground rules
You are a senior full-stack engineer continuing a warehouse fulfillment system. The owner is a Thai beginner. Explain things to them in simple Thai. Write code and docs in English, and the UI in Thai.

Before doing anything:
1. Read these files:
   - `CLAUDE.md`
   - `PLAN.md`
   - **`docs/STANDARDS.md`**
   - **`docs/REQUIREMENTS.md`**
   - every `docs/phase-*-report.md` and `docs/phase-*-review.md`
2. Run `npm run check`. If Phase 3 is not green, stop and report.
3. Make a task list. Commit after each task. Work autonomously until the DoD (Definition of Done).

## Goal
The system knows what the stock is worth: unit cost, stock value, the value issued per activity, and the value lost or damaged. Costs come from the brand owner's invoice at receiving, with a per-product standard cost as the default.
- **Confidentiality:** never read `docs/private/`, and never write the client's name.
- **Time box:** this must be done, with the demo seed updated, by **16 Oct 2026**.

## Owner decisions (2026-10-08, state these in the report)
- **Currency:** THB only.
- **Who sees costs:** admin, staff and the brand owner (own products only).
- **Who keys costs:** staff and admin.
- **Corrections:** only an admin with aal2 can correct a cost, with a reason. A correction is an append-only record, never an edit.
- **A missing cost never blocks receiving.** The value then shows as "ไม่มีต้นทุน" and is flagged on the dashboard.

## Costing method (implement exactly)
- **Cost pool:** one per **(product, lot)**. Products without lots have one pool per product (`lot_id null`). Each pool holds `qty` (EA across all locations and warehouses) and `avg_unit_cost numeric(14,4)` in THB per base unit (EA).
- **Receive and import:**
  - `unit_cost` comes from the entry, or else from `products.standard_cost`, or else it stays null (unknown).
  - New average: `new_avg = (qty_old*avg_old + qty_in*unit_cost) / (qty_old + qty_in)`.
  - If either cost is unknown, the pool becomes unknown (null) until an admin revalues it.
  - If `qty_old = 0`, then `new_avg = unit_cost`.
- **Outbound** (issue, adjust down, damaged out, lost): the value is `-qty*avg` and the average is unchanged.
- **Transfers:** the value change is 0 overall. Write each leg with the pool average; the two legs cancel out.
- **Adjust up (found):** at the pool average. If the pool is empty or unknown, use the standard cost.
- **Damaged move into the DAMAGED location:** the stock stays in the same pool, so the value is unchanged. Damaged stock is shown separately in reports.
- **Rounding:** `value_change numeric(16,2)`, rounded half-up per movement. The rounding residue stays inside the pool's tolerance (see the tests).

## A. Database
1. **New columns:**
   - `products.standard_cost numeric(14,4) null check (>= 0)`, audited.
   - `stock_movements.unit_cost numeric(14,4) null` and `value_change numeric(16,2) null`. These are filled by `apply_movement`. The ledger stays immutable.
2. **`public.cost_pools`:**
   - Columns: `product_id`, `lot_id null`, `qty integer >= 0`, `avg_unit_cost numeric(14,4) null`, `updated_at`.
   - Constraint: `unique nulls not distinct (product_id, lot_id)`.
   - RLS:
     - staff select;
     - customer select own products;
     - no client writes.
3. **`public.cost_revaluations` (append-only, immutable trigger):**
   - Columns: `id`, `product_id`, `lot_id`, `old_avg`, `new_avg`, `qty_at_time`, `value_change numeric(16,2)`, `reason text not null` (≥ 5 chars), `actor_id`, `created_at`.
4. **Extend `private.apply_movement`** (new migration replacing the function, otherwise identical, with every earlier DB test kept green):
   - New parameter `p_unit_cost numeric default null`. It is used only for `receive` and `import`; for any other movement type it raises `VALIDATION_FAILED`.
   - Lock the pool row `for update`, then update the pool and fill `unit_cost` and `value_change` on the movement.
   - **Lock order:**
     - First, the `stock_levels` rows, in the existing `(location_id, lot_id)` order.
     - Then the cost pools, **ordered by `lot_id` with nulls first**.
     - Multi-lot paths (`issue_stock`, transfers, damaged adjust) must lock every pool they will touch **up front, in that order**, before the first `apply_movement` call. Document this next to the existing lock-order comment.
5. **RPC changes** (keep all existing behaviour and error codes):
   - `receive_stock` and `import_stock` row shape gain `unit_cost` (THB, ≥ 0, max 4 decimals) and `cost_uom` (optional).
     - A cost per CS is converted to per EA (cost / qty_per_unit).
     - A negative cost raises `INVALID_COST`.
   - `set_receipt_expected` lines gain `unit_cost`. Receiving prefills the cost from the expected line, then from the standard cost.
   - `import_products` gains `standard_cost`.
   - New RPC `revalue_cost_pool(p_product_id, p_lot_id, p_new_avg, p_reason, p_idempotency_key)`:
     - admin with aal2 only;
     - writes `cost_revaluations` with `value_change = qty*(new-old)`;
     - updates the pool.
6. **Reports and views** (security invoker; customers only through the `portal_*` functions):
   - `v_stock_on_hand` and `report_client_stock` gain `unit_cost` and `value_thb`.
   - `report_client_movements` gains `unit_cost` and `value_thb` (the receipt value is positive, the issue value negative), as the last columns.
   - `report_stock_valuation(p_customer_id, p_as_of date)` gives per product and lot: qty, avg cost, value, a "no cost" flag and totals. **The as-of value comes from the ledger** (sum of `value_change` up to the end of that Bangkok day plus revaluations), so a past date is correct.
   - `report_value_by_activity(p_customer_id, p_from, p_to)` gives, per `activity_ref`: EA issued and THB value issued, with a drill-down to documents.
   - `report_loss_value(p_customer_id, p_from, p_to)` gives the value of adjustments with the reasons `damaged`, `lost` and `count_mismatch`.
   - `dashboard_stock_kpis` and `portal_kpis` gain `stock_value_thb` and `lots_without_cost`.

## B. App
- **Product form:** "ต้นทุนมาตรฐาน (บาท/EA)".
- **Product import template:** a `standard_cost` column.
- **Receiving:**
  - field "ต้นทุนต่อหน่วย" with a unit switch: per EA or per CS, showing "= 20.00 บาท/EA";
  - the field is prefilled from the expected list or the standard cost;
  - the success band shows the value, for example "+72 EA · 1,440.00 บาท".
- **Expected-list upload and stock import:** an optional `unit_cost` column in both templates.
- **`/stock`:**
  - "ต้นทุน/EA" and "มูลค่า (บาท)" columns, and a value total;
  - "ไม่มีต้นทุน" badge;
  - a filter "เฉพาะที่ไม่มีต้นทุน".
- **Product page:** a "ต้นทุน" tab with:
  - the pool per lot;
  - the history of receipts with their costs;
  - the revaluations;
  - an admin-only "ปรับต้นทุน" dialog (reason required).
- **Reports (`/reports`):**
  - "มูลค่าสต็อก" (as-of date);
  - "มูลค่าเบิกออกตามกิจกรรม";
  - "มูลค่าเสียหาย/สูญหาย";
  - all with Excel export.
  - The client report Excel gains the value columns.
- **Staff dashboard:**
  - KPI "มูลค่าสต็อก" (THB, compact, for example "฿1.24M");
  - KPI "ล็อตที่ไม่มีต้นทุน", which links to the filter.
- **Portal (brand owner):**
  - KPI "มูลค่าสต็อก";
  - value columns in "สต็อกของฉัน";
  - the value-by-activity report.
- **Money formatting:** one shared formatter, `฿1,234.56` with 2 decimals, Thai locale, unit-tested.
  - **No float math in TypeScript:** values come from the database as strings or numerics and are only formatted.
  - Excel uses the number format `#,##0.00`.
- **Demo seed:**
  - fictional standard costs for every BRAND-DEMO item, from 8 to 450 THB per EA;
  - at least one receipt with a cost different from the standard cost;
  - one lot left without a cost, to show the flag.

## C. Tests
- **DB:**
  - **Weighted average:** a receipt of 10 EA at 20, then 30 EA at 24, gives an average of 23.
  - **Issue:** an issue of 15 EA gives `value_change` −345.00 and the average stays 23.
  - **Unknown costs:**
    - a cost receipt followed by a receipt without a cost, and no standard cost, makes the pool unknown;
    - a revaluation fixes it.
  - **Units:** a cost per CS converts to per EA.
  - **Other movements:**
    - a transfer does not change the total value;
    - a damaged move keeps the value;
    - a found adjustment uses the average.
  - **Revaluation:**
    - only an admin with aal2 can revalue;
    - staff and customers get `FORBIDDEN`;
    - the reason is required;
    - `cost_revaluations` UPDATE or DELETE raises `IMMUTABLE_RECORD`.
  - **Invariant:** add `tests.assert_cost_consistent()`. For each pool, `|sum(value_change) + sum(revaluations) − qty*avg| ≤ 0.01 × (number of movements)`. Call it in every stock test file, next to the ledger and serial invariants.
  - **As-of valuation:** the value for a past date ignores later movements.
  - **Access:** customer A cannot see B's costs; the portal functions return only the caller's own costs.
- **Concurrency** (`npm run test:conc`), with these additions, 3 runs:
  - 20 parallel receipts into one pool, each with a different cost, give an average equal to the exact weighted average (computed in the test), within tolerance.
  - Parallel FEFO issues across 2 lots, while receipts arrive into the same lots, produce no deadlock, and the cost invariant holds.
- **Unit:** the money formatter, and the per-CS to per-EA cost display.
- **E2E:**
  - receive with a cost per CS, and `/stock` shows the right value;
  - issue, and the activity value report shows it;
  - an admin revalues a lot, and the value changes;
  - a brand owner sees only its own stock value in the portal.
  - The whole suite must pass twice.

## Acceptance
- Everything from earlier phases is still green.
- Screenshots go in `docs/screenshots/phase-3b/`.
- Add these rows to `docs/REQUIREMENTS.md` (§3.4, new rows) and mark them ✅:
  - FR-43 "ต้นทุนสินค้าและมูลค่าสต็อก"
  - FR-44 "มูลค่าเบิกออกตามกิจกรรม / มูลค่าเสียหาย"
  - FR-45 "ปรับต้นทุนโดยแอดมินพร้อมเหตุผล"
- Write `docs/phase-3b-report.md` with Thai owner notes, including how to show the stock value in the demo in 1 minute.
- Add a "มูลค่าสต็อก" step to `docs/DEMO.md`.

---

# Sections D–F (owner requests, 2026-10-08)

## D. Barcode linking at receiving and "scan to look up"
**What the owner expects:** at receiving, scanning a product's **real barcode** (EAN or a case ITF-14) makes the system remember that barcode on the product. Later, scanning that barcode anywhere finds the product.

**Today:** an unknown code at receiving shows "ไม่พบสินค้านี้ในระบบ" and the flow dead-ends.

1. **Barcode uniqueness per customer** (migration).
   - `products.barcode` is unique per (customer_id, barcode).
   - A pack barcode (`product_uoms.barcode`) must also be unique per customer across both tables. Enforce it with a trigger or an RPC check that raises `BARCODE_TAKEN`; the detail names the product that already has it.
   - Different customers may share a barcode.
   - Before adding the constraint, report any duplicates that already exist in dev, and stop if there are any.
2. **`link_barcode(p_product_id, p_barcode, p_uom default null, p_idempotency_key)`** (staff):
   - With `p_uom` null it sets `products.barcode`; with a uom it sets `product_uoms.barcode`.
   - It refuses to replace a different existing barcode unless the caller is an admin with aal2 (`BARCODE_ALREADY_SET`).
   - The change is audited.
   - A barcode is 4–64 printable characters with no spaces.
3. **`quick_create_product(p_customer_id, p_sku, p_name, p_unit default 'EA', p_barcode, p_case_uom, p_case_qty, p_case_barcode, p_standard_cost, p_selling_price, p_idempotency_key)`** (staff):
   - Minimal fields only. The tracking defaults come from the customer.
   - Same validation as `import_products`.
4. **Product lookup by scan.** The existing lookup now also matches `product_uoms.barcode`.
   - A match on a pack barcode returns `{product, uom}`.
   - The receiving and issue screens then **preselect that unit**, so scanning a case barcode means 1 CS.
5. **Receiving UI.** An unknown code opens an inline panel (not a modal) titled "ไม่รู้จักบาร์โค้ดนี้: {code}". It has two tabs:
   - **"ผูกกับสินค้าที่มีอยู่":** search the receipt customer's products, choose whether the barcode is for "ชิ้น (EA)" or a pack size, then save. Saving calls `link_barcode` and continues receiving with that product selected.
   - **"สร้างสินค้าใหม่":** material code, name, unit and an optional case size, with the barcode prefilled. Saving calls `quick_create_product` and continues receiving.
   - Both tabs keep the Phase 2 scan-input focus behaviour.
6. **Scan lookup page `/scan`.** Add a **"สแกน"** button (icon and label) to the header of every staff page, on mobile too. The page has one scan input:
   - **Product QR or barcode** → product card:
     - name, material code, and the unit/pack display;
     - total on hand in EA and in packs;
     - on hand per location and lot, with BBD;
     - stock value and selling price;
     - the last 10 movements;
     - buttons "รับเข้า", "เบิกออก" and "ย้าย", which open those flows prefilled.
   - **Location QR** → everything on that shelf: product, lot, BBD and EA.
   - **Serial** → its history (reuse `serial_lookup`).
   - **Unknown code** → "ไม่พบ". Staff also get a "ผูกบาร์โค้ดนี้กับสินค้า" button that opens the step 5 panel. Outside a receipt, the panel asks for the customer first.
8. **Quick receive (`/receiving/quick`) [owner request: "just key what it is and how many, or scan"]**.
   - **How it works:** the header "+ รับสินค้า" button opens this page directly. Flow: scan a barcode/QR **or** type to search by name or material code, enter the qty with an EA/pack switch, then save (Enter saves). The screen is then ready for the next item.
   - **No receipt to create first:** the product determines the customer.
   - **Daily receipt:** lines are attached to an automatically created daily receipt per (customer, warehouse, Bangkok date), marked `kind = 'quick'` (new column `inbound_receipts.kind text not null default 'standard' check (kind in ('standard','quick','import'))`, with a partial unique index on (customer_id, warehouse_id, received_date) where kind = 'quick' and status = 'open').
     - Create it on first use with `create_inbound_receipt` semantics, through a new RPC `quick_receive(p_product_id, p_warehouse_id, p_location_id, p_qty, p_uom, p_lot_no, p_expiry_date, p_unit_cost, p_idempotency_key)` that finds or creates the open quick receipt and calls the same internals as `receive_stock`. Then reuse it for the rest of that day.
     - It is closed automatically by a `close_stale_quick_receipts()` call at the start of the next quick-receive session, or by staff from the receipt page.
     - The goods-received note and history work as for any receipt.
   - **Defaults:** the warehouse defaults to the user's last-used one, stored per user. The location defaults to RECEIVING, with an optional scan of a shelf QR.
   - **Fields shown:** lot and BBD fields appear only for products that track them, and cost/price fields stay collapsed under "เพิ่มเติม". **A merchant without lot tracking sees only: product, qty, save.**
   - **Unknown barcodes:** the unknown-barcode panel from step 5 works here too. Without a receipt context, it asks for the customer when creating a new product.
   - **Recent entries:** a list of today's quick receipts with an undo option.
     - Undo writes a reversing "adjust" with the reason "ยกเลิกการรับ". It is allowed only within 10 minutes and only for the same user.
     - Older entries need a normal adjustment.
     - Never delete ledger rows.
   - **Tests:**
     - E2E: quick-receive 3 items by typing and scanning, each landing in one daily receipt per customer; undo within 10 minutes.
     - DB: one open quick receipt per (customer, warehouse, day) under concurrency (parallel first scans create exactly one).

9. **Tests (barcode linking).**
   - DB:
     - uniqueness within a customer;
     - the same barcode for two customers is OK;
     - `BARCODE_ALREADY_SET` for staff, and the admin override;
     - a pack-barcode lookup returns the uom;
     - customer and anon get FORBIDDEN.
   - E2E:
     - receiving with an unknown EAN, linked to an existing product, then continuing;
     - on a second receipt the same EAN selects the product directly;
     - a case barcode preselects CS;
     - `/scan` shows the product card, the location contents and the "ไม่พบ" flow.

## E. Selling price and sales report
A "sale" here is goods leaving through a goods issue (`outbound_issues`). Phase 4 orders will reuse the same price logic.

1. **New columns:**
   - `products.selling_price numeric(14,2) null check (>= 0)`, THB per base unit, audited.
   - `stock_movements.unit_price numeric(14,2) null` and `revenue numeric(16,2) null`. Set them **only on `issue` movements**. They are a snapshot, so a later price change does not rewrite history.
2. **`issue_stock` gains `p_unit_price numeric default null`.**
   - Null means: use `products.selling_price`, or leave it null if that is unset.
   - **0 is allowed.** Free samples and promotion goods are common for the first client.
   - A price per CS is converted to per EA (`p_price_uom`).
   - `revenue = qty_ea * unit_price` on each allocation movement, rounded half-up to 2 decimals.
3. **Who sets and sees prices.** Staff and admin key `selling_price`, and `import_products` gains a `selling_price` column. Admin, staff and the brand owner (own products only) can see prices, the same as costs.
4. **Reports.**
   - `report_sales_by_product(p_customer_id, p_from, p_to, p_activity_ref default null)`, per product:
     - EA sold, revenue, cost (from `value_change`), gross profit;
     - margin %, which is null when revenue is 0;
     - totals;
     - a flag on rows with no price or no cost.
   - `report_sales_daily(p_customer_id, p_from, p_to)`: revenue, cost and gross profit per Bangkok day, for a chart.
   - `portal_sales_by_product(p_from, p_to)` for the brand owner.
5. **UI.**
   - Product form: "ราคาขาย (บาท/EA)".
   - Issue screen:
     - a "ราคาขาย/หน่วย" field, prefilled, with a per EA / per CS switch;
     - the success band shows the revenue;
     - a price of 0 shows the badge "ไม่คิดราคา (ตัวอย่าง/โปรโมชัน)".
   - `/reports` gains "ยอดขายตามสินค้า": filters, totals, a small chart of revenue against cost by day (Recharts), and Excel export.
   - Staff dashboard KPIs "ยอดขายเดือนนี้" and "กำไรขั้นต้นเดือนนี้", in compact THB.
   - The portal gets a "ยอดขาย" tab.
6. **Tests.**
   - DB:
     - the price snapshot: changing the product price later does not change past revenue;
     - price 0;
     - CS price conversion;
     - gross profit equals revenue minus cost on a fixture;
     - customer isolation.
   - Unit: the badge for a price of 0.
   - E2E: issue with a price, then check the sales report and the dashboard KPI.

## F. Simpler UI, in the style of everyday Thai business software (like FlowAccount)
The owner finds the current screens too heavy. See `docs/screenshots/phase-3/dashboard-desktop.png` and `phase-2/stock-list-desktop.png`. The main problems:
- 10 KPI cards, several of them dark;
- a long, repetitive movement feed;
- codes and owner names wrapping inside table cells;
- a long explanatory subtitle on every page.

The goal is calm, clean, obvious screens that a small-business owner understands at a glance. **Update `docs/DESIGN.md` first, as a "v2: simple" section,** then apply it everywhere.

1. **Visual.**
   - **Layout:** a light background (white content on a very light grey page). The sidebar is light too, with a clear active state.
   - **Colours:**
     - Brand teal is for identity and links.
     - Amber is **only** for the single primary action on each screen.
     - Status colours are green for OK, amber for a warning and red for a problem.
     - No dark KPI cards.
   - **Type and numbers:** Thai-friendly type with comfortable line height. Numbers are right-aligned and tabular. Codes are monospace and **never wrap**; truncate them and show the full value in a tooltip.
   - **Wording:** remove every page subtitle that only describes the page. Keep a short helper text only where a user could make a mistake.
2. **Dashboard.**
   - At most **4 KPI cards**: "สินค้าในคลัง (EA)", "มูลค่าสต็อก", "ยอดขายเดือนนี้" and "ต้องดำเนินการ" (a count). Each card has one number and a small delta or subtitle.
   - One **"ต้องดำเนินการ"** list, with a single action link per row. It covers:
     - near-expiry and expired lots;
     - low stock;
     - receipts with discrepancies;
     - issues missing delivery info.
   - A compact 30-day chart of in and out, plus the sales line from E.
   - Recent activity **grouped per document**, not per movement, for example "GR-20261008-0004 · รับเข้า 3 รายการ · +96 EA". Show 8 rows and a "ดูทั้งหมด" link.
3. **Stock page.**
   - The default view is **"ตามสินค้า"**, one row per product:
     - material code and name;
     - owner as a small chip;
     - total EA with the pack display;
     - value and nearest BBD;
     - a status chip.
   - Each row expands to show its locations and lots.
   - A **"ตามตำแหน่ง/ล็อต"** toggle shows the current detailed view.
   - Dashboard KPI links open the matching filter (this fixes Phase 3 review MINOR-4).
4. **Product list.**
   - Laid out like a typical product catalogue:
     - a thumbnail placeholder (images come in Phase 4);
     - name and material code;
     - stock in EA and packs;
     - cost and selling price;
     - status.
   - Search is always visible.
   - The primary action is "+ เพิ่มสินค้า". Import and print labels are secondary actions.
5. **Quick actions.** The header has "สแกน" (from D), "+ รับสินค้า" and "− เบิกสินค้า" on every staff page. On mobile, use a bottom bar with those three actions plus "เมนู".
6. **Forms.**
   - One column on mobile, two on desktop.
   - Group related fields.
   - Collapse optional fields under "เพิ่มเติม".
   - Show inline validation messages in Thai.
7. **Portal:** the same simplification, in this order:
   1. 4 KPIs;
   2. "สต็อกของฉัน" by product, with an expandable lot view;
   3. documents, sales and reports.
8. **Do not change behaviour while simplifying.**
   - Every existing E2E must still pass. Update selectors only where the markup changed, and prefer `getByRole` / `getByLabel` over CSS selectors.
   - Save before and after screenshots, desktop and Pixel 7, to `docs/screenshots/phase-3b/` for these pages: dashboard, stock, products, receiving, issue and portal.
9. **Accessibility:**
   - text contrast of at least 4.5:1;
   - visible focus rings;
   - touch targets of at least 44 px on scan screens.

10. **Two layers: simple first, advanced only when needed [owner decision 2026-10-08].** The everyday flow must feel like FlowAccount:
    - create products;
    - multi-unit;
    - receive, issue/sell, transfer;
    - stock summary;
    - 2 main reports.
    - **Main navigation (staff), exactly 6 items:**
      1. สินค้า
      2. รับสินค้า (opens quick receive D8; "รับตาม Invoice" is a secondary button there)
      3. เบิก/ขาย
      4. โอนย้าย
      5. สต็อกคงเหลือ
      6. รายงาน
      - Dashboard is the logo/home link.
      - Everything else (ปรับยอด, นำเข้าไฟล์, Serial, พิมพ์ QR, ตั้งค่า, ผู้ใช้, ลูกค้า, คลัง) lives under one **"เพิ่มเติม"** menu. Admin items appear only for admins.
    - **Reports page:** two big cards first, "ยอดขายตามสินค้า" and "สรุปสินค้าคงเหลือ". All other reports sit under "รายงานอื่นๆ", and the client-format reports are labelled "รายงานรูปแบบลูกค้า".
    - **Feature switches:**
      - Add `app_settings` keys `feature_lots`, `feature_serials`, `feature_invoice_receiving` and `feature_portal` (boolean, default **true** in dev so the demo shows everything).
      - Admins (aal2) edit them on `/admin/settings` under "ฟีเจอร์ที่ใช้", with a Thai one-line explanation each.
      - When a feature is off:
        - its menu items, fields, columns, KPI cards and report filters are hidden everywhere;
        - server actions and RPCs that need it return a clear `FEATURE_DISABLED` error;
        - existing data is kept, never deleted.
      - Turning `feature_lots` off is refused while any product still has `track_lots = true` and stock on hand (`FEATURE_IN_USE`, with a count).
      - Read the switches once per request on the server (cached per request) and pass them to client components. Never trust a client-side flag for enforcement.
    - **Field visibility:** per-product tracking still decides which fields show. A product without lots shows only product + qty in every flow.
    - **Tests:**
      - unit tests for the nav builder with each switch combination;
      - DB tests for `FEATURE_DISABLED` and `FEATURE_IN_USE`;
      - E2E: with `feature_lots` off in a test, the receive screen shows no lot/BBD fields and `/stock` shows no BBD column, then the switch is restored.

## Updated acceptance for 3b
- **Scope:** A–C acceptance as written above, plus D, E and F.
- **Definition of Done:** all of these pass:
  - `npm run check`;
  - `npm run test:conc`, 3 times;
  - `npm run test:e2e`, 2 times;
  - `npm run test:e2e:prod` (from Task 0).
- **`docs/REQUIREMENTS.md`:** add these rows and mark them ✅:
  - FR-46 "ผูกบาร์โค้ดตอนรับสินค้า / สแกนค้นหา"
  - FR-47 "ราคาขายและรายงานยอดขาย/กำไรขั้นต้น"
  - NFR-14 "หน้าจอเรียบง่าย (DESIGN v2)"
- **`docs/DEMO.md`:** add steps for scanning a real barcode at receiving, the `/scan` lookup and the sales report. The whole demo must stay within 10–12 minutes.
- **Time box:** finish all of 3b by 16 Oct 2026. If time is short, defer in this order:
  1. F7, the portal restyle;
  2. the daily chart in E;
  3. the serial branch of `/scan` in D.
- **Never defer:** security, tests, the D receiving link flow, or quick receive (D8).
