# Phase 2 — Stock ledger, scanning, receipts, stock reports

## Role and ground rules
You are a senior full-stack engineer continuing a warehouse fulfillment system. The owner is a Thai beginner: explain in simple Thai, write code/docs in English, UI in Thai.

Before doing anything:
1. Read `CLAUDE.md`, `PLAN.md`, **`docs/STANDARDS.md`**, all `docs/phase-*-report.md` and `docs/phase-*-review.md`.
2. Check the repo state and run `npm run check`. If the previous phase is not green, stop and report.
3. Make a task list. Work in order. Commit after each task. Work autonomously until DoD; stop only for **Stop and ask** items.

## Goal
Stock can only change through audited, atomic, idempotent database functions. Staff receive goods against an inbound receipt by scanning, move stock between locations/warehouses, and adjust with a reason. Reports: stock on hand, Stock Card, movements, all exportable to Excel. **This phase is the heart of the system. Stock numbers must never be wrong.**

---

## A. Database

### A1. Tables
- `create type public.movement_type as enum ('receive','adjust','transfer_out','transfer_in','pick','unpick','return','count');` (pick/unpick/return/count are used in later phases. Define them now.)
- `public.stock_levels`: `id uuid pk`, `product_id fk not null`, `location_id fk not null`, `lot_id fk null`, `on_hand integer not null default 0 check (on_hand >= 0)`, `updated_at`, **`unique nulls not distinct (product_id, location_id, lot_id)`**. Indexes: `product_id`, `location_id`, `lot_id`.
- `public.stock_movements`: `id bigint generated always as identity pk`, `product_id`, `location_id`, `lot_id null`, `movement_type`, `qty_change integer not null check (qty_change <> 0)`, `balance_after integer not null check (balance_after >= 0)`, `reason text`, `reference_type text`, `reference_id uuid`, `actor_id uuid not null`, `created_at`. Indexes: `(product_id, created_at, id)`, `(location_id, created_at)`, `(reference_type, reference_id)`, `(actor_id, created_at)`, `(created_at)`. **Immutable trigger.**
- `public.inbound_receipts`: `id`, `receipt_no text unique` (generated `GR-YYYYMMDD-####` per Bangkok day, gap-free is not required, but it must be unique under concurrency: use a per-day counter row locked `for update`), `customer_id fk`, `warehouse_id fk`, `supplier_ref text`, `note text`, `status text check (status in ('open','closed'))`, `created_by`, `created_at`, `closed_by`, `closed_at`.
- RLS:
  - `stock_levels`: staff select all. Customer select rows whose product belongs to them. **No client writes.**
  - `stock_movements`: **staff select only.** Customers read their movements through `portal_*` functions in Phase 5. **No client writes.**
  - `inbound_receipts`: staff select. Writes only through RPCs. Customer select own (read-only).
- Revoke insert/update/delete on `stock_levels`, `stock_movements` from `authenticated`.

### A2. Core function (not callable by clients)
`private.apply_movement(p_product_id, p_location_id, p_lot_id, p_qty_change, p_type, p_reason, p_reference_type, p_reference_id) returns public.stock_movements`
1. Validate: product active; location active; `p_lot_id` is required iff the product has `track_lots`, and the lot must belong to the product.
2. `insert into stock_levels … on conflict do nothing` (ensures the row exists).
3. `update stock_levels set on_hand = on_hand + p_qty_change, updated_at = now() where <key> and on_hand + p_qty_change >= 0 returning on_hand`. If no row is returned, raise `INSUFFICIENT_STOCK` with detail `{product_id, location_id, lot_id, requested, on_hand}`. This single atomic UPDATE is what makes concurrent changes safe.
4. Insert the movement with `balance_after` and `actor_id = auth.uid()` (raise `FORBIDDEN` if null), and return it.

### A3. Public RPCs (all `security definer`, `set search_path = ''`, staff only, idempotent per STANDARDS §5.9; revoke from public/anon, grant to authenticated; each re-checks the role first)
1. `create_inbound_receipt(p_customer_id, p_warehouse_id, p_supplier_ref, p_note, p_idempotency_key)` → receipt row.
2. `receive_stock(p_receipt_id, p_product_id, p_location_id, p_qty integer, p_lot_no text, p_expiry_date date, p_note text, p_idempotency_key)`:
   - Receipt must be `open` (`RECEIPT_CLOSED`). The product's customer must equal the receipt's customer (`WRONG_CUSTOMER`). The location must be in the receipt's warehouse (`WRONG_WAREHOUSE`) and its kind must be `storage` or `receiving` (`INVALID_LOCATION_KIND`). `p_qty` between 1 and 100000 (`INVALID_QUANTITY`).
   - If the product tracks lots: `p_lot_no` is required (`LOT_REQUIRED`). Upsert the lot. If the product tracks expiry, `p_expiry_date` is required (`EXPIRY_REQUIRED`). If the lot already exists with a different expiry → `LOT_EXPIRY_MISMATCH`. If the product does not track lots, lot params must be null (`LOT_NOT_ALLOWED`).
   - Calls `apply_movement(type 'receive', reference 'inbound_receipt')`.
3. `close_inbound_receipt(p_receipt_id, p_idempotency_key)`: a receipt with zero lines cannot be closed (`RECEIPT_EMPTY`).
4. `adjust_stock(p_product_id, p_location_id, p_lot_id, p_qty_change, p_reason_code text, p_reason_note text, p_idempotency_key)`:
   - `p_reason_code` in (`count_mismatch`, `damaged`, `lost`, `found`, `other`). `other` requires a note of ≥ 5 chars (`REASON_REQUIRED`).
   - If `abs(p_qty_change) > adjust_admin_threshold` (from `app_settings`), the caller must be an admin with aal2 (`ADJUSTMENT_REQUIRES_ADMIN`).
   - `damaged` with a negative qty also needs a matching `+qty` into the warehouse's DAMAGED location in the same transaction (moves the goods to quarantine instead of erasing them).
5. `transfer_stock(p_product_id, p_lot_id, p_from_location_id, p_to_location_id, p_qty, p_idempotency_key)`: from ≠ to (`SAME_LOCATION`). Destination kind must not be `damaged` (use adjust/damaged instead). Lock both `stock_levels` rows **in ascending location_id order** before applying `transfer_out` then `transfer_in`. Works across warehouses. Both movements share a generated `reference_id`.

Register every new error code in `src/lib/errors.ts` with a Thai message.

### A3b. Serial-tracked products (`products.track_serial = true`)
The ledger stays quantity-based (`stock_levels` / `stock_movements`). Serials are an extra, always-consistent layer. **Invariant:** for every serial product, the number of `serials` with `status = 'in_stock'` per (product, location, lot) **equals** `stock_levels.on_hand`. Write `tests.assert_serials_consistent()` and call it next to `assert_ledger_consistent()` in every stock test.
- `receive_stock` gains `p_serials text[]` and `p_generate_serials boolean`:
  - Manufacturer mode: `p_serials` given, `p_qty = cardinality(p_serials)` (`SERIAL_COUNT_MISMATCH`), no duplicates inside the request (`SERIAL_DUPLICATE_IN_REQUEST`), none already existing for this product (`SERIAL_EXISTS`, detail lists them), max 1000 per call.
  - Generated mode: `p_generate_serials = true` creates `p_qty` serials `S-XXXXXXXX` and returns them so the UI can print unit labels immediately.
  - A non-serial product with serial params → `SERIAL_NOT_ALLOWED`. A serial product without either mode → `SERIAL_REQUIRED`.
  - Each serial gets `status in_stock`, location, lot, and a `received` event linked to the movement.
- `transfer_stock` and `adjust_stock` gain `p_serials text[]`, which is required for serial products (and qty = its length):
  - Every serial must be `in_stock` at the source location/lot (`SERIAL_NOT_AT_LOCATION`, detail lists them).
  - Transfer updates `location_id` + a `moved` event.
  - Negative adjust: reason `lost` → status `lost`; `damaged` → moves to the DAMAGED location with status `damaged`.
  - Positive adjust (`found`): a known serial with status `lost` → back to `in_stock`; an unknown serial → created (`source manufacturer`).
- Read: `serial_lookup(p_serial_no text)` (staff): matches across products, returns each serial with product, status, location, lot and its full event history.
- UI:
  - **Receiving a serial product:** a "สแกนเลขประจำเครื่อง" list mode. Each scan adds a row (duplicate scan → red error, beep). There is a running count, remove-row, and "บันทึก n ชิ้น". A toggle "ไม่มีเลขจากโรงงาน → สร้างเลขให้" (generated mode) prints unit labels right after saving.
  - Move/adjust: scan serials instead of typing a qty.
  - `/serials` lookup page for staff.
- Concurrency: two parallel receipts with overlapping manufacturer serials → exactly one succeeds for each duplicate serial and the invariant holds. Parallel transfers of the same serial → one wins.
- E2E: receive 3 manufacturer serials (typed scans), a duplicate scan is rejected, generated mode prints 2 labels, move 1 serial, `/serials` shows its history.

### A4. Read functions/views (`security invoker`, so RLS applies)
- View `v_stock_on_hand`: product (sku, name, customer code), warehouse, location code + kind, lot_no, expiry_date, on_hand. Only rows with `on_hand > 0`.
- View `v_product_stock_summary`: per product: `on_hand_storage` (storage + receiving kinds), `on_hand_damaged`, `reserved` (constant 0 for now; Phase 4 replaces this view), `available = on_hand_storage - reserved`.
- Function `report_stock_card(p_product_id, p_from date, p_to date, p_warehouse_id uuid default null)` returns rows: one **opening balance** row (sum of all movements before `from`, Bangkok time), then each movement in the range ordered by `(created_at, id)` with a running balance (window function), then a **closing** row. Optional lot filter param. Max range 366 days (`RANGE_TOO_LARGE`).
- Function `report_movements(p_from, p_to, p_customer_id, p_warehouse_id, p_types movement_type[], p_actor_id, p_cursor bigint, p_limit int)` → keyset pagination on `id desc`. Limit max 200.

---

## B. App

### B1. Scan input component (`src/components/scan-input.tsx`)
- One input that works with **both** a keyboard-wedge scanner (characters + Enter) and the **camera** (button "สแกนด้วยกล้อง" opens an inline camera panel, not a modal, using `html5-qrcode` or `@zxing/browser`, whichever is better maintained at install time; check). It stops the camera on unmount and on success.
- Always keeps focus on the input while on a scan page (refocus after each action) but does not steal focus from qty inputs.
- Calls `parseScan()`. Ignores the identical code if it is scanned again within 1500 ms (scanner double-read). Plays beep/buzz + vibrate per STANDARDS §7.
- Product lookup by barcode: if several products match, show a chooser with customer code + name. On a receipt page, filter to the receipt's customer.
- Camera note: camera works only on `localhost` or HTTPS. Document in the README how to test from a phone on the LAN (`next dev --experimental-https` or a tunnel) and explain it to the owner in the report.

### B2. Receiving `/receiving`
- List of receipts (open first), filter by customer/warehouse/status.
- New receipt: customer, warehouse, supplier ref, note → opens `/receiving/[id]`.
- `/receiving/[id]` (mobile-first scan screen):
  1. Location: defaults to the warehouse's RECEIVING location. Scan an `L-` code to change it (must be in this warehouse).
  2. Scan a product (must belong to the receipt's customer, otherwise a red error "สินค้านี้ไม่ใช่ของร้าน …").
  3. Big qty input (default 1, numeric keypad), lot/expiry fields only if the product tracks them (expiry date picker in Thai format).
  4. "บันทึก" → `receive_stock` → green confirmation showing the product, `+qty` and the new balance at that location. Focus returns to the scan input.
  - Lines table for this receipt (live after each save). "ปิดใบรับ" (confirm dialog) → `close_inbound_receipt`.
- Print `/receiving/[id]/print`: A4 goods received note (ใบรับสินค้า): receipt no, date (Thai), customer, warehouse, supplier ref, lines (SKU, name, lot, expiry, qty, location), total qty, signature boxes "ผู้ส่งของ" / "ผู้รับของ".

### B3. Move `/scan/move`
Scan the source location → scan the product (show on-hand per lot at that location and pick the lot if there are several) → qty (≤ on hand, checked client-side for UX and enforced by the DB) → scan the destination location → confirm → `transfer_stock`.

### B4. Adjust `/stock/adjust`
Pick product/location/lot (scan or search) → current on-hand shown → +/− qty → reason code (Thai labels) + note → confirm dialog that states the resulting balance → `adjust_stock`. If over the threshold for a non-admin, show the Thai explanation that an admin must do this.

### B5. Stock and reports
- `/stock`: `v_stock_on_hand` with filters (customer, warehouse, location kind, search, expiring within N days if lots), totals row, Excel export.
- `/products/[id]` gets tabs: "สต็อกตามตำแหน่ง" and "Stock Card" (date range, default this month, Bangkok; opening/closing rows highlighted; export).
- `/reports/movements`: filters + keyset "โหลดเพิ่ม" + export.
- **Excel export** via a route handler streaming exceljs:
  - `src/lib/excel.ts` → `escapeCell(v)`: if a string starts with `=`, `+`, `-`, `@`, tab or CR, prefix it with `'`. Unit-test it (including Thai text and negative numbers stored as numbers, which must stay numbers).
  - Thai column headers, a title row with the report name + filters + generated time (Bangkok), number formats, frozen header, auto column width (capped).
  - Server re-validates params with zod, caps at 50,000 rows (`EXPORT_TOO_LARGE`), uses the user-scoped client (RLS), and calls `log_export` **before** streaming.
  - Filename: `<report>_<YYYYMMDD-HHmm>.xlsx`, ASCII only.

---

## C. Tests
- **DB tests** (`200_*.test.sql` …):
  - `apply_movement` cannot be called by `authenticated` (no `private` execute through the API, and a direct call is denied).
  - Each RPC: happy path; **every** error code listed above; customer → FORBIDDEN; anon → denied; idempotent replay returns the identical response and does **not** create a second movement; same key + different params → `IDEMPOTENCY_CONFLICT`.
  - Balance math: a sequence of receive/adjust/transfer produces correct `on_hand` and `balance_after` on every movement; `sum(qty_change)` per (product, location, lot) equals `on_hand` (write this as a reusable invariant check `tests.assert_ledger_consistent()` and call it at the end of every stock test file).
  - Lot rules: `LOT_REQUIRED`, `LOT_NOT_ALLOWED`, `EXPIRY_REQUIRED`, `LOT_EXPIRY_MISMATCH`.
  - Threshold: staff over the threshold → `ADJUSTMENT_REQUIRES_ADMIN`; admin aal1 → same; admin aal2 → OK.
  - Damaged adjust moves qty into DAMAGED.
  - Stock card: opening/closing balances; a movement at `2026-01-31 17:30 UTC` belongs to **Feb 1** Bangkok; running balance correct; `RANGE_TOO_LARGE`.
  - Customer A reading `v_stock_on_hand` sees only their rows; customer cannot select `stock_movements`.
  - `stock_movements` UPDATE/DELETE → `IMMUTABLE_RECORD`, even for the table owner path used by tests.
- **Concurrency** (`npm run test:conc`, against dev as the seeded staff user, fixtures created under a unique `TEST-CONC-<timestamp>` product):
  1. on_hand 10, fire **30 parallel** `adjust_stock(-1)` (distinct keys, under the threshold) → exactly 10 succeed, 20 fail with `INSUFFICIENT_STOCK`, final on_hand 0, exactly 10 movements.
  2. **Deadlock test:** 20 parallel transfers A→B and 20 parallel B→A (qty 1 each, both locations start with 20) → no deadlock errors, total units conserved (40), ledger consistent.
  3. **Same idempotency key sent 10 times in parallel** → exactly one movement.
  4. 20 parallel `receive_stock` on one receipt → 20 movements, unique, sum correct.
- **Unit:** `escapeCell`, date range → UTC bounds, export param schemas, scan de-duplication logic.
- **E2E:** staff creates a receipt for SHOP-A, "scans" (types `P-…` + Enter) a SHOP-A product, qty 5 → success + balance 5; scanning a SHOP-B product shows the wrong-customer error; closes the receipt; the print page shows the line. Move 2 units to another location. Adjust −1 with a reason. `/stock` shows the right numbers. The Stock Card shows opening 0 → +5 → −1 … closing. Excel export downloads, and the file opens with exceljs in the test with the correct headers and rows. Customer A cannot open `/receiving` or `/stock`.

## Stop and ask the owner
- Nothing expected. If a DB design question comes up that changes stock semantics, stop and ask.

## Phase-specific acceptance
- All concurrency tests pass **3 runs in a row**.
- `tests.assert_ledger_consistent()` passes at the end of every stock test.
- Manually test the camera scan on the owner's phone if they are available (ask once; if not, note it in the report as a follow-up).
