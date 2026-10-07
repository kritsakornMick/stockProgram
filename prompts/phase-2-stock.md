# Phase 2: Stock ledger, receiving against invoices, goods issue with FEFO, stock reports

## Role and ground rules
You are a senior full-stack engineer continuing a warehouse fulfillment system. The owner is a Thai beginner. Explain in simple Thai, write code and docs in English, and write the UI in Thai.

Before doing anything:
1. Read these files: `CLAUDE.md`, `PLAN.md`, **`docs/STANDARDS.md`**, **`docs/REQUIREMENTS.md`**, every `docs/phase-*-report.md` and every `docs/phase-*-review.md`.
2. Check the repo state and run `npm run check`. If Phase 1 is not green, stop and report.
3. Make a task list. Work in order and commit after each task. Work autonomously until the Definition of Done (DoD). Stop only for **Stop and ask** items.

## Goal
Stock can change only through audited, atomic, idempotent database functions. The phase covers five flows:
- **Receiving:** staff receive goods against the brand owner's invoice by scanning, and the system compares what arrived with what was expected.
- **Goods issue:** staff issue goods out against a delivery document, and the system suggests lots by **FEFO**.
- **Move:** staff move stock between locations.
- **Adjust:** staff adjust stock with a reason.
- **Import:** staff import opening stock from Excel.

The reports are stock on hand, Stock Card, movements, and the **first client's stock movement report format**, all exportable to Excel. **This phase is the heart of the system. Stock numbers must never be wrong.**

## ⚡ Context: first target client and deadline
The first real customer is a large pet-food brand owner. Its name is in `docs/private/`, which is gitignored. **Never read `docs/private/` and never put the client's name anywhere.** The owner demos Phases 1–3 on **20 Oct 2026**, and Phases 1–3 must work by **17 Oct**.
- **Time box for this phase:** finish by **13 Oct 2026**.
- **If time runs short:** defer in this order, and list each item under "Deferred" in the report:
  1. the cross-warehouse transfer UI;
  2. the `/serials` lookup page;
  3. generated-serial label printing.
- **Never defer:** the DB rules, RLS, the tests, or any **[T]** item.

The client's report must contain, at minimum, these fields **[T]**:
- Material Code
- Material Description
- BBD
- Qty in EA
- Activity
- Date of receive
- Invoice number from the brand owner
- Date of delivery
- Delivery document

Goods arrive in **cases (CS)** and are counted in **EA**. Every unit is food with a **BBD**, so outbound must be **FEFO** (first-expiry, first-out). Serial tracking is **off** for this customer. Reports are produced **weekly and monthly**, plus a **stock movement report within 24 h after a delivery**.

## Owner decisions (state these in the report)
- A deactivated customer blocks all of its portal users (Phase 1 review, MAJOR-2).
- The receiving tolerance is zero. Any difference between expected and received must be explained with a note before the receipt can be closed.
- Expired lots cannot be issued, except by an admin with aal2 and a reason.
- Choosing a lot other than the FEFO suggestion is allowed for staff, but needs a reason, and the reason is recorded.

---

## Task 0: Phase 1 review follow-ups (do first, one commit each)
1. Read `docs/phase-1-review.md` and fix **MAJOR-1**, **MAJOR-2** and **MINOR-1, 2 and 4** exactly as described there.
2. Commit the reviewer's pending files as `docs: phase 1 review and phase 2 prompt`:
   - `docs/phase-1-review.md`
   - this prompt
   - `prompts/README.md`
   - the removal of `prompts/drafts/phase-2-stock.md`
3. Before committing, check that `git status` lists nothing under `docs/private/`.

---

## A. Database (one migration per numbered group; after each one: apply, regenerate types, run advisors)

### A1. Tables
- **`movement_type` enum:** `create type public.movement_type as enum ('receive','issue','adjust','transfer_out','transfer_in','pick','unpick','return','count','import');`
  - `pick`, `unpick`, `return` and `count` are used in later phases.
  - `issue` is the goods issue in this phase. Phase 4 orders use `pick`.
- **`public.stock_levels`:**
  - Columns: `id uuid pk`, `product_id fk not null`, `location_id fk not null`, `lot_id fk null`, `on_hand integer not null default 0 check (on_hand >= 0)`, `updated_at`.
  - Constraint: **`unique nulls not distinct (product_id, location_id, lot_id)`**.
  - Indexes: `product_id`, `location_id`, `lot_id`.
- **`public.stock_movements`:**
  - Columns: `id bigint generated always as identity pk`, `product_id`, `location_id`, `lot_id null`, `movement_type`, `qty_change integer not null check (qty_change <> 0)` (always EA), `balance_after integer not null check (balance_after >= 0)`, `entered_uom text null`, `entered_qty integer null`, `reason text`, `reference_type text`, `reference_id uuid`, `actor_id uuid not null`, `created_at`.
  - `entered_uom` and `entered_qty` record what the user typed, for example `CS` × 3. Both are null when the user entered EA.
  - `reference_type` is one of `inbound_receipt`, `outbound_issue`, `adjustment`, `transfer`, `stock_import`.
  - Indexes: `(product_id, created_at, id)`, `(location_id, created_at)`, `(reference_type, reference_id)`, `(actor_id, created_at)`, `(created_at)`.
  - **Immutable trigger.**
- **`public.inbound_receipts`** **[T]**:
  - Columns: `id`, `receipt_no text unique`, `customer_id fk`, `warehouse_id fk`, `supplier_invoice_no text null`, `activity_ref text null`, `received_date date not null default (now() at time zone 'Asia/Bangkok')::date`, `note text`, `status text check (status in ('open','closed'))`, `discrepancy_note text null`, `created_by`, `created_at`, `closed_by`, `closed_at`.
  - `receipt_no` format: `GR-YYYYMMDD-####`.
  - UI labels: `supplier_invoice_no` is "เลขที่ Invoice เจ้าของสินค้า", `activity_ref` is "กิจกรรม/แคมเปญ" (free text, max 200) and `received_date` is "วันที่รับ".
- **`public.inbound_receipt_expected`** **[T] FR-41**:
  - Columns: `id`, `receipt_id fk`, `product_id fk`, `expected_qty integer not null check (expected_qty > 0)` (EA), `lot_no text null`, `expiry_date date null`.
  - Constraint: `unique nulls not distinct (receipt_id, product_id, lot_no)`.
- **`public.outbound_issues`** **[T]**:
  - Columns: `id`, `issue_no text unique`, `customer_id`, `warehouse_id`, `delivery_doc_no text null`, `activity_ref text null`, `ship_to text null` (destination or drop-point name; **no personal phone or address in this phase**), `delivered_date date null`, `note`, `status text check (status in ('open','closed'))`, `created_by`, `created_at`, `closed_by`, `closed_at`.
  - `issue_no` format: `GI-YYYYMMDD-####`.
  - UI labels: "ใบเบิก/ส่งสินค้าออก", "เลขที่เอกสารการส่ง (Delivery Doc)", "วันที่ส่ง".
- **Document numbers:**
  - Use a per-(prefix, Bangkok day) counter table, locked `for update`.
  - Numbers must be unique under concurrency; they do not have to be gap-free.
- **RLS:**
  - `stock_levels`: staff select all; a customer selects rows whose product is theirs. **No client writes.**
  - `stock_movements`: **staff select only.** Customers read movements through `portal_*` functions in Phase 5. **No client writes.**
  - `inbound_receipts`, `inbound_receipt_expected`, `outbound_issues`: staff select; customer selects own; writes only through RPCs.
  - Revoke insert, update and delete on all of these tables from `authenticated`.
- **Serial lock (Phase 1 MINOR-3):** `SERIAL_MODE_LOCKED` now also fires when the product has any `stock_levels.on_hand > 0`.

### A2. Core function (not callable by clients)
`private.apply_movement(p_product_id, p_location_id, p_lot_id, p_qty_change, p_type, p_reason, p_reference_type, p_reference_id, p_entered_uom default null, p_entered_qty default null) returns public.stock_movements`

1. **Validate:**
   - the product is active;
   - the location is active;
   - `p_lot_id` is required iff the product has `track_lots`, and the lot must belong to the product.
2. Ensure the row exists: `insert into stock_levels … on conflict do nothing`.
3. **Apply the change atomically:**
   - Run `update stock_levels set on_hand = on_hand + p_qty_change, updated_at = now() where <key> and on_hand + p_qty_change >= 0 returning on_hand`.
   - If no row is returned, raise `INSUFFICIENT_STOCK` with detail `{product_id, location_id, lot_id, requested, on_hand}`.
4. Insert the movement with `balance_after` and `actor_id = auth.uid()`, and return it.
   - Raise `FORBIDDEN` if `auth.uid()` is null.

**UoM helper:** `private.to_base_qty(p_product_id, p_uom text, p_qty integer) returns integer`.
- A null uom or the product's `unit` means ×1.
- Otherwise multiply by `product_uoms.qty_per_unit`.
- Raise `UOM_NOT_FOUND` for an unknown uom, and `INVALID_QUANTITY` if the result is outside 1–1,000,000.

### A3. Public RPCs
All are `security definer` with `set search_path = ''`, staff only, and idempotent per STANDARDS §5.9. Revoke them from public and anon, grant them to authenticated, and have each one re-check the caller's role first. Quantities accept `p_uom` (CS etc.); stock is always EA.

1. **`create_inbound_receipt(p_customer_id, p_warehouse_id, p_supplier_invoice_no, p_activity_ref, p_received_date, p_note, p_idempotency_key)`**
   - `p_received_date` defaults to today (Bangkok). It may not be in the future (`INVALID_DATE`).
   - The customer must be active (`CUSTOMER_INACTIVE`).
2. **`set_receipt_expected(p_receipt_id, p_lines jsonb, p_idempotency_key)`** **[T] FR-41**
   - Replaces the expected lines while the receipt is open and has no movements (`RECEIPT_STARTED` otherwise).
   - Each line: `{sku, qty, uom?, lot_no?, expiry_date?}`. `sku` must be a product of the receipt's customer.
   - Maximum 2000 lines. All-or-nothing, with row numbers in error details.
3. **`receive_stock(p_receipt_id, p_product_id, p_location_id, p_qty, p_uom, p_lot_no, p_expiry_date, p_note, p_idempotency_key)`**
   - **Receipt checks:**
     - the receipt is `open` (`RECEIPT_CLOSED`);
     - the product belongs to the receipt's customer (`WRONG_CUSTOMER`);
     - the location is in the receipt's warehouse (`WRONG_WAREHOUSE`);
     - the location kind is `storage` or `receiving` (`INVALID_LOCATION_KIND`).
   - **Lot rules:**
     - lot required → `LOT_REQUIRED`;
     - expiry required → `EXPIRY_REQUIRED`;
     - the lot already exists with a different expiry → `LOT_EXPIRY_MISMATCH`;
     - lot parameters on a non-lot product → `LOT_NOT_ALLOWED`.
   - Calls `apply_movement('receive', 'inbound_receipt', entered uom/qty)`.
   - Receiving a product that is not in the expected list is **allowed**. The UI warns.
4. **`close_inbound_receipt(p_receipt_id, p_discrepancy_note, p_idempotency_key)`**
   - Zero lines → `RECEIPT_EMPTY`.
   - If expected lines exist and any (product, lot) differs from what was received, a note of ≥ 5 characters is required (`DISCREPANCY_NOTE_REQUIRED`). Differences are short, over, not in the list, or a BBD mismatch.
5. **`get_receipt_reconciliation(p_receipt_id)`** (staff read, `security invoker`)
   - Returns one row per (product, lot) with: expected EA, received EA, difference, and status `ok | short | over | unexpected | bbd_mismatch`.
6. **`create_outbound_issue(p_customer_id, p_warehouse_id, p_delivery_doc_no, p_activity_ref, p_ship_to, p_delivered_date, p_note, p_idempotency_key)`** **[T]**
7. **`suggest_fefo(p_issue_id, p_product_id, p_qty_ea)`** (staff read) **[T] FR-38**
   - Returns allocation rows `(location_id, location_code, lot_id, lot_no, expiry_date, qty)`. The rows cover the qty from:
     - non-damaged, active locations of the issue's warehouse;
     - non-expired lots (expiry ≥ today, Bangkok);
     - ordered by `expiry_date asc nulls last, lot_no, location_code`.
   - If the stock is not enough, it returns what exists plus a `shortfall` value.
8. **`issue_stock(p_issue_id, p_product_id, p_qty, p_uom, p_allocations jsonb, p_override_reason text, p_idempotency_key)`** **[T]**
   - **Allocations:**
     - With null `p_allocations`, the server allocates by FEFO itself, inside the transaction, after locking the candidate `stock_levels` rows **in a stable order**.
     - With given `p_allocations` (`[{location_id, lot_id, qty}]`): if they differ from the FEFO order, `p_override_reason` ≥ 5 characters is required (`FEFO_OVERRIDE_REASON_REQUIRED`).
   - **Expired lots:** an expired lot in an allocation raises `LOT_EXPIRED`, unless the caller is an admin with aal2 **and** gave an override reason.
   - The sum of the allocations must equal the qty in EA (`ALLOCATION_MISMATCH`).
   - Each allocation calls `apply_movement('issue', 'outbound_issue')`. The override reason goes into `reason`.
9. **`close_outbound_issue(p_issue_id, p_delivered_date, p_delivery_doc_no, p_idempotency_key)`**
   - Zero lines → `ISSUE_EMPTY`.
   - `delivered_date` and `delivery_doc_no` are required at close (`DELIVERY_INFO_REQUIRED`). They may be filled in later than creation.
10. **`adjust_stock(p_product_id, p_location_id, p_lot_id, p_qty_change, p_reason_code, p_reason_note, p_idempotency_key)`**
    - `p_reason_code` is one of `count_mismatch`, `damaged`, `lost`, `found`, `other`. `other` requires a note of ≥ 5 characters (`REASON_REQUIRED`).
    - If `abs(p_qty_change) > adjust_admin_threshold`, the caller must be an admin with aal2 (`ADJUSTMENT_REQUIRES_ADMIN`).
    - `damaged` with a negative qty also moves `+qty` into the warehouse's DAMAGED location in the same transaction.
11. **`transfer_stock(p_product_id, p_lot_id, p_from_location_id, p_to_location_id, p_qty, p_idempotency_key)`**
    - from ≠ to (`SAME_LOCATION`).
    - The destination may not be `damaged`.
    - Lock both rows **in ascending location_id order**, then apply `transfer_out` and `transfer_in`.
    - Works across warehouses. Both movements share one `reference_id`.
12. **`import_stock(p_customer_id, p_warehouse_id, p_supplier_invoice_no, p_activity_ref, p_received_date, p_rows jsonb, p_idempotency_key)`** **[T] FR-42**
    - Creates a **closed** inbound receipt and one `import` movement per row.
    - Row shape: `{sku, qty, uom?, lot_no?, expiry_date?, location_code?}`. `location_code` defaults to the warehouse's RECEIVING location.
    - Same validation as `receive_stock`, with row numbers in error details. Maximum 5000 rows. All-or-nothing.

Register every new error code in `src/lib/errors.ts` with a Thai message.

### A3b. Serial-tracked products (`products.track_serial = true`)
Keep the serial design from the original plan:
- **Invariant:** for every serial product, the count of `serials` with `status = 'in_stock'` per (product, location, lot) equals `stock_levels.on_hand`.
  - Write `tests.assert_serials_consistent()`.
  - Call it next to `tests.assert_ledger_consistent()` in every stock test.
- **`receive_stock`** gains `p_serials text[]` and `p_generate_serials boolean`.
  - **Manufacturer mode:**
    - the qty must equal the number of serials (`SERIAL_COUNT_MISMATCH`);
    - no duplicates inside the request (`SERIAL_DUPLICATE_IN_REQUEST`);
    - no serial may already exist (`SERIAL_EXISTS`, with the list);
    - maximum 1000 per call.
  - **Generated mode:** creates `S-XXXXXXXX` serials and returns them.
  - A non-serial product with serial parameters → `SERIAL_NOT_ALLOWED`. A serial product with neither mode → `SERIAL_REQUIRED`.
- **`transfer_stock`, `adjust_stock` and `issue_stock`** gain `p_serials text[]`, required for serial products.
  - Every serial must be `in_stock` at the source (`SERIAL_NOT_AT_LOCATION`).
  - A transfer adds a `moved` event.
  - An issue sets the status to `shipped` and adds a `shipped` event.
  - A negative `lost` adjustment sets `lost`; `damaged` moves the serial to DAMAGED.
  - A `found` adjustment brings a lost serial back, or creates an unknown one.
- **`serial_lookup(p_serial_no)`** (staff) returns the serial's product, status, location, lot and full history.

### A4. Read views and functions
All are `security invoker`, so RLS applies.
- **`v_stock_on_hand`:** product (sku, name, customer code, unit), warehouse, location code and kind, lot_no, expiry_date, `days_to_expiry`, on_hand. Only rows with `on_hand > 0`.
- **`v_product_stock_summary`:** `on_hand_storage`, `on_hand_damaged`, `reserved` (always 0 for now), `available`, `nearest_expiry`.
- **`report_stock_card(p_product_id, p_from, p_to, p_warehouse_id default null, p_lot_id default null)`:**
  - Returns an opening row, the movements with a running balance, and a closing row.
  - Day boundaries are Bangkok time.
  - Maximum range 366 days (`RANGE_TOO_LARGE`).
- **`report_movements(p_from, p_to, p_customer_id, p_warehouse_id, p_types, p_actor_id, p_cursor, p_limit)`:** keyset pagination on `id desc`, limit at most 200.
- **`report_client_movements(p_customer_id, p_from, p_to, p_activity_ref default null, p_kind default 'all')`** **[T]**: the first client's format.
  - Returns one row per receipt or issue **line**, aggregated per (document, product, lot).
  - Columns: `material_code`, `material_description`, `bbd`, `qty_ea` (positive for receipts, negative for issues), `activity`, `received_date`, `invoice_no`, `delivered_date`, `delivery_doc_no`, `doc_no`, `doc_type` (`receive | issue | adjust | import`), `location_code`, `actor_name`.
  - Adjustments and imports appear with the fields that apply to them.
  - `p_kind` is one of `all | receive | issue`.
- **`report_client_stock(p_customer_id, p_as_of date default today)`** **[T]**: stock amount per material code and lot with BBD, qty EA, and qty in the largest pack size (for example "12 CS + 5 EA"), as of the end of `p_as_of` (Bangkok time). The as-of value comes from the ledger, not from `stock_levels`.

---

## B. App

### B1. Scan input (`src/components/scan-input.tsx`)
- Keyboard-wedge scanner support: characters followed by Enter.
- Camera scanning: a "สแกนด้วยกล้อง" button opens an **inline** panel. Use `@zxing/browser` or `html5-qrcode`, whichever is better maintained when you install it. Stop the camera on unmount and on a successful scan.
- **Focus:** keep focus on the scan input, but never steal it from qty inputs.
- **Parsing:** use `parseScan()` and ignore the same code repeated within 1500 ms.
- **Feedback:** beep, buzz and vibrate per STANDARDS §7. **Wrong scan: red, error buzz and vibration, and the flow does not advance.**
- **Product lookup:** match by QR code, barcode or material code. If several products match, show a chooser. On a document page, filter the products to the document's customer.
- **README:** document how to test the camera from a phone on the LAN, using HTTPS or a tunnel.

### B2. Receiving `/receiving` [T]
- **List:** open receipts first, with filters for customer, warehouse, status, invoice number and activity.
- **New receipt:** customer, warehouse, invoice number, activity, received date, note.
- **Expected list (optional):** in the "รายการที่ต้องได้รับ (ตาม Invoice)" section, staff either type lines or upload Excel/CSV through a template download, a preview of the bad rows, and a commit.
- **`/receiving/[id]`** (mobile-first):
  1. The location defaults to RECEIVING. Scanning an `L-` code changes it.
  2. Scan a product.
     - Wrong customer → red error.
     - Not in the expected list → **orange warning "ไม่อยู่ในรายการ Invoice"** with a confirm button.
  3. Qty with a **unit switch** (EA / CS ×24 …) that shows "= 72 EA".
  4. Lot and BBD fields appear only if the product tracks them. When the expected list has a lot/BBD for the product, prefill it.
  5. Save → green confirmation showing `+72 EA` and the new balance.
  - A **reconciliation panel** sits next to the lines table: per product/lot it shows expected, received, the difference, and a ✅/⚠️ status. It updates after each save.
  - **"ปิดใบรับ":** if there are differences, the dialog lists them and requires a note.
- **Print `/receiving/[id]/print`:** an A4 goods-received note. It shows the receipt number, the invoice number, the activity, and the lines (material code, description, lot, BBD, qty in EA and in entered units, location). It also lists the differences, if any, and has signature boxes.

### B3. Goods issue `/issues` [T]
- **List and new form:** customer, warehouse, delivery doc number, activity, ship-to, delivered date (all optional until close).
- **`/issues/[id]`:**
  1. Scan or search a product.
  2. Enter the qty and unit.
  3. The system shows the **FEFO suggestion**: lot, BBD and location per allocation row, with near-expiry lots (≤ 30 days) highlighted amber.
  4. "ยืนยันตามที่แนะนำ" issues by FEFO.
  5. "เลือกล็อตเอง" lets staff scan a location and lot. If the choice is not FEFO, a reason is required.
  - **Expired lots:** shown struck through, and not selectable for staff.
- **Close:** requires the delivered date and the delivery doc number.
- **Print:** an A4 delivery / issue note (ใบส่งสินค้า) with signature boxes.

### B4. Move `/scan/move`
1. Scan the source location.
2. Scan the product, then pick the lot.
3. Enter the qty.
4. Scan the destination.
5. Confirm.

### B5. Adjust `/stock/adjust`
1. Pick the product, location and lot.
2. The current on-hand is shown.
3. Enter ± qty, a reason and a note.
4. Confirm the resulting balance.

If the change is over the threshold and the user is not an admin, show the Thai explanation.

### B6. Stock import `/stock/import` [T]
Download a template, upload, preview the bad rows with row numbers, then commit (`import_stock`). This follows the same pattern as the product import (route handlers, re-parse on commit).

### B7. Stock and reports
- **`/stock`:** `v_stock_on_hand` with filters for customer, warehouse, location kind, search, and "BBD within N days". It has a totals row and Excel export.
  - Lots with BBD ≤ 30 days are amber; expired lots are red.
- **`/products/[id]`:** tabs "สต็อกตามตำแหน่ง" and "Stock Card" (date range and export).
- **`/reports/movements`:** filters, keyset "โหลดเพิ่ม", and export.
- **`/reports/client`** **[T]**: two tabs, "Stock Movement Report" (`report_client_movements`) and "Stock Amount Report" (`report_client_stock`).
  - Filters: customer, date range, activity, kind.
  - Date presets: **สัปดาห์นี้ / สัปดาห์ที่แล้ว / เดือนนี้ / เดือนที่แล้ว / 24 ชม. ล่าสุด**.
  - Column headers are **English with Thai underneath**, because the client reads English report fields.
  - Excel export uses the same layout.
- **Excel** (`src/lib/excel.ts`):
  - `escapeCell` is unit-tested. Numbers stay numbers.
  - Each sheet has a title row with the report name, filters and generated time (Bangkok), a frozen header and capped column widths.
  - Exports are limited to 50,000 rows (`EXPORT_TOO_LARGE`), use the user-scoped client, and call `log_export` before streaming.
  - File names are ASCII only, for example `stock-movement_BRAND-DEMO_20261001-20261007.xlsx`.
- **Navigation:** the sidebar gets "รับสินค้า", "เบิก/ส่งออก", "สต็อก", "ย้าย", "ปรับยอด" and "รายงาน".

### B8. Demo seed [T]
Extend `npm run seed:dev`. It stays idempotent, and it calls the RPCs as the seed staff user, so the ledger is real. It creates fictional data for **BRAND-DEMO**:
- **Receipts:** 3 receipts with invoice numbers (`INV-DEMO-0001…`) and activities ("Pet Expo 2026", "KOL Review ต.ค.", "Online Sampling Q4").
  - One receipt has an expected list with one short line, closed with a discrepancy note.
  - Goods are received in CS.
- **Lots:** BBDs spread so that the demo shows variety: at least one lot expires within 30 days, and one lot is already expired.
- **Issues:** 3 goods issues with delivery doc numbers (`DO-DEMO-0001…`) and delivered dates in the past 10 days, issued by FEFO.
- **Adjustments:** one `damaged` adjustment.

Use no real brand, product or person names.

---

## C. Tests
- **DB tests** (`200_*.test.sql` …):
  - **Access:** `apply_movement` and `to_base_qty` are not callable by `authenticated`.
  - **Every RPC:**
    - the happy path;
    - **every** error code above;
    - customer → FORBIDDEN;
    - anon → denied;
    - an idempotent replay returns the same response and creates no second movement;
    - the same key with different parameters → `IDEMPOTENCY_CONFLICT`.
  - **Ledger:** add `tests.assert_ledger_consistent()`: the sum of `qty_change` per key equals `on_hand`, and `balance_after` is correct. Call it at the end of every stock test file.
  - **UoM:** receiving 3 CS (qty_per_unit 24) gives +72 EA, with `entered_uom` = CS and `entered_qty` = 3. An unknown uom → `UOM_NOT_FOUND`.
  - **Reconciliation:** check the ok, short, over, unexpected and bbd_mismatch statuses. Closing with differences and no note → `DISCREPANCY_NOTE_REQUIRED`; with a note, the close succeeds.
  - **FEFO:**
    - the suggestion order with three lots of different BBD across two locations;
    - expired lots are excluded;
    - a non-FEFO allocation without a reason → `FEFO_OVERRIDE_REASON_REQUIRED`;
    - an expired lot as staff → `LOT_EXPIRED`;
    - an expired lot as admin aal2 with a reason → OK;
    - `ALLOCATION_MISMATCH`.
  - **Stock card:** the opening and closing rows. A movement at `2026-01-31 17:30 UTC` belongs to **1 Feb** Bangkok. `RANGE_TOO_LARGE`.
  - **Client reports:**
    - the row fields come from the right documents;
    - stock as of a past date, after later movements, equals the ledger sum as of that date;
    - customer A cannot read customer B's rows.
  - **Immutability:** `stock_movements` UPDATE or DELETE → `IMMUTABLE_RECORD`.
  - **Serial invariants:** as in A3b.
  - **Phase 1 review fixes:** `log_admin_action` access; an inactive customer blocks its portal users.
- **Concurrency** (`npm run test:conc`, against dev, using unique `TEST-CONC-<ts>` fixtures):
  1. on_hand 10 and 30 parallel `adjust_stock(-1)` → exactly 10 succeed and 20 fail with `INSUFFICIENT_STOCK`; final on_hand 0.
  2. 20 parallel transfers A→B and 20 parallel B→A → no deadlock errors, and the units are conserved.
  3. The same idempotency key sent 10 times in parallel → exactly one movement.
  4. 20 parallel `receive_stock` on one receipt → all correct.
  5. **FEFO race [T]:** two lots of 10 each and 15 parallel `issue_stock(qty 2, server-allocated)` → exactly 10 succeed, the oldest-BBD lot is emptied first, and nothing goes negative.
  6. Parallel `create_inbound_receipt` on the same day → unique `receipt_no`.
- **Unit:** `escapeCell`, date presets to UTC bounds (including week boundaries), UoM display ("12 CS + 5 EA"), export param schemas, scan de-duplication.
- **E2E:**
  - **Receiving:** create a SHOP-A receipt with an invoice and an activity, add an expected list (2 lines), scan the product (type `P-…` + Enter), receive 2 CS → reconciliation ✅ for line 1 and ⚠️ short for line 2. Closing asks for a note. The print page shows the invoice number and the difference.
  - **Wrong customer:** scanning a SHOP-B product shows the error.
  - **Issue:** create an issue, add a product, and check the FEFO suggestion shows the earliest BBD first. Confirm, then close with a delivery doc → the client report shows one receive row and one issue row with every required field filled in.
  - **Move, adjust, stock:** move 2 units; adjust −1 with a reason; `/stock` totals are right.
  - **Stock Card:** shows opening → closing.
  - **Exports:** the Excel export of `/reports/client` opens with exceljs, and the headers match.
  - **Stock import:** a 3-row file with one bad row → the preview shows the row number; after fixing it, the commit succeeds.
  - **Customer access:** customer A cannot open `/receiving`, `/issues` or `/stock`.

## Stop and ask the owner
- Nothing expected. If a DB design question would change stock semantics, stop and return the question; do not guess.

## Phase-specific acceptance
- All concurrency tests pass **3 runs in a row**.
- `tests.assert_ledger_consistent()` passes at the end of every stock test.
- After `npm run seed:dev`, both `/reports/client` tabs for BRAND-DEMO show realistic data with **every [T] field filled**. Put screenshots in `docs/screenshots/phase-2/`.
- `git grep -i` for the client's name returns nothing. Check generic words only; do not open `docs/private/`.
- Update the status column of `docs/REQUIREMENTS.md` for the FR rows this phase completes.
- The report (`docs/phase-2-report.md`) contains:
  - the deviations;
  - the deferred items;
  - Thai owner notes, including how to demo the receiving → issue → report flow in 5 minutes.
