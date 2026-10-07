# Phase 4 — Orders: reserve, pick, pack (photo proof on R2), ship, cancel, returns

## Role and ground rules
You are a senior full-stack engineer continuing a warehouse fulfillment system. The owner is a Thai beginner: explain in simple Thai, write code/docs in English, UI in Thai.

Before doing anything:
1. Read `CLAUDE.md`, `PLAN.md`, **`docs/STANDARDS.md`**, all `docs/phase-*-report.md` and `docs/phase-*-review.md`.
2. Check the repo state and run `npm run check`. If the previous phase is not green, stop and report.
3. Make a task list. Work in order. Commit after each task. Work autonomously until DoD; stop only for **Stop and ask** items.

## Goal
Orders flow `pending → picking → packed → shipped` (or `cancelled`), with stock **reserved** on creation so the system can never promise more than it has, **deducted at pick time from the exact location/lot scanned**, photo proof at packing, and returns/RTS put back into stock or quarantine. Order and return reports are added.

## Key business rules (do not change without asking)
- **Available to promise** for a product = on_hand in `storage` + `receiving` locations − **reserved**, where reserved = Σ `(qty − picked_qty)` over order items whose order is `pending` or `picking`.
- Creating an order **fails** if any line exceeds available (`INSUFFICIENT_AVAILABLE`, detail lists the SKUs with requested/available). No backorders.
- Stock leaves the shelf at **pick** (movement `pick`, negative, from the scanned location/lot).
- Cancelling an order that has picks: picked units go back into the warehouse's RECEIVING location (movement `unpick`, positive), to be put away later with "ย้าย".
- Packing requires every line fully picked and, if `app_settings.require_pack_photo` (default true), at least one photo.
- Status changes happen **only** through RPCs. Clients have no update grant on `orders`.

---

## A. Database

### A1. Tables
- `create type public.order_status as enum ('pending','picking','packed','shipped','cancelled');`
- `public.orders`: `id`, `customer_id fk`, `warehouse_id fk`, `order_no text not null` (the merchant's reference), `unique(customer_id, order_no)`, `qr_code text unique` (prefix `O`, generated like products), `tracking_code text unique not null` (12 Crockford base32 chars via `private.gen_token(12)`, used for public tracking in Phase 5; **never** sequential), `status order_status not null default 'pending'`, recipient fields (`recipient_name`, `recipient_phone`, `recipient_address`, `recipient_postcode`, all text with length checks), `carrier text`, `carrier_tracking_no text`, `note text`, `sla_due_at timestamptz not null`, `created_by`, `created_at`, `picking_started_at`, `packed_at`, `packed_by`, `shipped_at`, `shipped_by`, `cancelled_at`, `cancelled_by`, `cancel_reason`, `updated_at`. Indexes: `(customer_id, created_at)`, `(status, sla_due_at)`, `warehouse_id`.
- `public.order_items`: `id`, `order_id fk`, `product_id fk`, `qty int check (qty > 0)`, `picked_qty int not null default 0 check (picked_qty between 0 and qty)`, `unique(order_id, product_id)`. Product must belong to the order's customer (trigger → `WRONG_CUSTOMER`).
- `public.order_picks`: `id`, `order_item_id fk`, `location_id`, `lot_id`, `qty int check (qty > 0)`, `movement_id bigint fk stock_movements`, `picked_by`, `picked_at`, `reversed boolean not null default false`.
- `public.order_photos`: `id`, `order_id fk`, `object_key text unique not null`, `content_type text`, `size_bytes int`, `uploaded_by`, `created_at`.
- `public.returns`: `id`, `return_no` (`RT-YYYYMMDD-####`), `customer_id`, `warehouse_id`, `order_id null fk`, `reason text check in ('rts_undeliverable','customer_return','damaged_in_transit','other')`, `carrier_tracking_no`, `note`, `received_by`, `received_at`.
- `public.return_items`: `id`, `return_id fk`, `product_id`, `lot_id null`, `qty int > 0`, `condition text check in ('good','damaged')`, `location_id fk`, `movement_id bigint`.
- `app_settings` seeds: `require_pack_photo = true`, `sla_cutoff_hour = 14` (orders created before 14:00 Bangkok are due by 23:59 the same Bangkok day, otherwise 23:59 the next day; write it as `private.compute_sla_due(created_at)` and unit-test it in SQL).
- RLS: staff select all of these. Customer select own `orders`, `order_items`, `order_photos` (metadata only), `returns`, `return_items`. **No client insert/update/delete** on any of them (everything goes through RPCs).
- Add `orders` to the realtime publication.
- Replace `v_product_stock_summary` so `reserved` and `available` are real (via `private.product_reserved(product_id)` and an aggregate CTE, not N+1 queries).

### A2. RPCs (security definer, staff only unless noted, idempotent, `set search_path = ''`)
1. `create_order(p_customer_id, p_warehouse_id, p_order_no, p_recipient jsonb, p_note, p_items jsonb /* [{product_id, qty}] */, p_idempotency_key)`:
   - Validate the customer is active, items non-empty (≤ 200 lines), no duplicate products, qty 1–10000, products active and belonging to the customer.
   - **Lock the involved product rows `for update` in ascending id order** (serializes reservations per product), compute available inside the lock, then insert. This is what prevents overselling under concurrency.
   - Sets `sla_due_at`.
2. `import_orders(p_customer_id, p_warehouse_id, p_rows jsonb, p_idempotency_key)`: rows grouped by `order_no` (each row = one line: order_no, recipient fields, sku, qty). All-or-nothing. Resolve SKUs within the customer (`SKU_NOT_FOUND` with the list). Same availability rules, checked across the whole file (two orders in the file for the same SKU must fit together). Max 2000 orders / 10000 lines.
3. `pick_item(p_order_item_id, p_location_id, p_lot_id, p_qty, p_idempotency_key)`:
   - Lock the order row `for update`. Status must be `pending` or `picking` (`INVALID_STATUS_TRANSITION`). The first pick sets `picking` + `picking_started_at`.
   - `p_qty ≤ qty − picked_qty` (`OVER_PICK`). The location must be in the order's warehouse and of kind storage/receiving.
   - `apply_movement(type 'pick', -qty, reference 'order')`, insert `order_picks`, increment `picked_qty`.
4. `unpick_item(p_pick_id, p_idempotency_key)`: only while `picking`. Reverses one pick back to its **original** location (movement `unpick`), marks the pick reversed, decrements `picked_qty`.
5. `mark_packed(p_order_id, p_idempotency_key)`: status `picking`. All lines fully picked (`PICK_INCOMPLETE`). Photo rule (`PHOTO_REQUIRED`).
6. `mark_shipped(p_order_id, p_carrier, p_carrier_tracking_no, p_idempotency_key)`: status `packed`. Carrier and tracking no required.
7. `cancel_order(p_order_id, p_reason, p_idempotency_key)`: from `pending` (just releases the reservation) or `picking` (non-reversed picks → `unpick` into the warehouse's RECEIVING location). `packed`/`shipped` → `INVALID_STATUS_TRANSITION` (a shipped order comes back as a return instead).
8. `register_order_photo(p_order_id, p_object_key, p_content_type, p_size_bytes)`: **service_role only** (called by the server after verifying the upload in R2). Order not shipped/cancelled. Max 10 photos per order (`PHOTO_LIMIT`).
9. `delete_order_photo(p_photo_id)`: staff. Only before `packed`. Returns the object key so the server deletes it from R2 afterwards.
10. `receive_return(p_customer_id, p_warehouse_id, p_order_id null, p_reason, p_carrier_tracking_no, p_note, p_items jsonb /* [{product_id, lot_no?, qty, condition, location_id?}] */, p_idempotency_key)`: `good` → the given storage/receiving location (default RECEIVING); `damaged` → the warehouse's DAMAGED location. Movement type `return`. If `p_order_id` is given, the products must be from that order and qty ≤ shipped qty minus already-returned qty (`RETURN_EXCEEDS_SHIPPED`).
- Every status transition is validated by one function `private.assert_transition(from, to)` with an explicit allowed list. Test the whole 5×5 matrix.

### A2b. Serials in the order flow (serial products only)
- Add the FK `serials.order_id → orders.id`.
- `pick_item` gains `p_serials text[]`, which is required for serial products (qty = its length). Every serial must be `in_stock` at the scanned location/lot (`SERIAL_NOT_AT_LOCATION`). Effect: status `picked`, `location_id` null, `order_id` set, `picked` event. Table `order_pick_serials(order_pick_id, serial_id)`.
- On the pick screen, scanning a serial (an `S-` code or a manufacturer serial) identifies the product and line automatically. A serial belonging to another merchant or another product → "สินค้าไม่ตรงกับออเดอร์".
- `unpick_item` → serials back to `in_stock` at the original location (`unpicked` event). `cancel_order` from picking → serials `in_stock` at RECEIVING.
- `mark_shipped` → all picked serials of the order become `shipped` (`shipped` event).
- `receive_return` gains a per-item `serials text[]` for serial products: each serial must be `shipped`, and if `p_order_id` is given it must belong to that order (`SERIAL_NOT_IN_ORDER`). good → `in_stock` at the chosen location; damaged → `damaged` at DAMAGED; `returned` event.
- The packing slip lists the serials per line (merchants often need them for warranty).
- Tests: the serial invariant after every flow; a serial cannot be picked twice concurrently; a return of a serial that was never shipped is rejected.

### A3. Reports (security invoker)
- `report_orders_summary(p_from, p_to, p_customer_id, p_warehouse_id)` → per Bangkok day × status counts, plus units shipped.
- `report_sla(p_from, p_to, p_customer_id)` → orders shipped, on-time count (`shipped_at <= sla_due_at`), on-time %, average and p90 hours from created to shipped, currently overdue (not shipped and `now() > sla_due_at`).
- `report_returns(p_from, p_to, p_customer_id)` → count by reason, units good vs damaged, return rate % (returned orders / shipped orders in the range).
- Extend `dashboard_stock_kpis` with a new `dashboard_order_kpis()`: today's new / pending / picking / packed / shipped / overdue counts.

---

## B. Photo storage — Cloudflare R2

### B1. Owner setup (STOP and ask, give Thai click-by-click steps)
1. Cloudflare dashboard → R2 → create bucket `fulfillment-dev` (location hint: Asia-Pacific). **Keep public access OFF.**
2. Bucket → Settings → CORS policy:
   ```json
   [{"AllowedOrigins":["http://localhost:3000"],"AllowedMethods":["PUT","GET","HEAD"],"AllowedHeaders":["content-type","content-length"],"MaxAgeSeconds":3600}]
   ```
3. R2 → Manage API tokens → Create token: **Object Read & Write**, **only** this bucket. Put the Account ID, Access Key ID, Secret Access Key and bucket name in `.env.local` (`R2_*`). Never paste them in chat.
4. (Decide later, ask the owner) Lifecycle rule: delete objects under prefix `proof/` after N days (the plan suggests 90). Record their decision in the report.

### B2. Server
- `src/lib/r2.ts` (`server-only`): S3 client (`@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`), endpoint `https://<account>.r2.cloudflarestorage.com`, region `auto`.
- Action `requestPhotoUpload(orderId, contentType, sizeBytes)`: `requireRole(staff)`; confirm the order is visible to the user (user-scoped select) and not shipped/cancelled; `contentType ∈ {image/webp, image/jpeg}`, `sizeBytes ≤ 2 MB`; key `proof/<orderId>/<uuid>.<ext>`; presigned **PUT** valid 5 minutes **with ContentType and ContentLength signed** (a mismatching upload is rejected by R2).
- Action `confirmPhotoUpload(orderId, key)`: key must match `^proof/<orderId>/[0-9a-f-]{36}\.(webp|jpg)$`; `HeadObject` to verify it exists and its size/type match the limits; then `register_order_photo` via the admin client. If the head check fails → delete the object and return an error.
- Action `getPhotoUrls(orderId)`: user-scoped select of `order_photos` (RLS decides visibility, which also works for customers in Phase 5) → presigned GET valid 1 hour.
- Deleting a photo: RPC first, then `DeleteObject`. If R2 deletion fails, log it and record the key in `public.r2_orphans` (service-role only table) for a later cleanup script `npm run r2:cleanup` (guarded).

### B3. Client
- Capture with `<input type="file" accept="image/*" capture="environment">`. Compress in the browser: decode with `createImageBitmap(file, { imageOrientation: 'from-image' })`, resize so the long edge is ≤ 1600 px, encode WebP quality 0.75 via `OffscreenCanvas`/canvas (falls back to JPEG 0.8 if WebP encoding is unsupported). Re-encoding strips EXIF/GPS. Show the upload progress and a thumbnail grid.

---

## C. App pages
- `/orders`: list with filters (status, customer, warehouse, date, overdue only), search (order_no, tracking no, recipient name), live updates, status badges from `status.ts`, overdue highlighted.
- `/orders/new`: customer + warehouse → recipient fields → add lines by scan or search (shows **available** per product live) → create. `/orders/import`: like product import (xlsx/csv, windows-874 handling, preview with row errors, template download).
- `/orders/[id]`: header (status timeline with Thai timestamps), items (qty / picked), picks (with unpick while picking), photos, actions by status: "เริ่มหยิบ" → pick screen, "แพ็กแล้ว", "จัดส่งแล้ว" (carrier select: Flash, J&T, Kerry/KEX, Thailand Post, SPX, Ninja Van, other + tracking no), "ยกเลิก" (reason, confirm).
- **Pick screen** `/orders/[id]/pick` (mobile-first): for each remaining line show **suggested locations/lots** (on_hand > 0, storage/receiving, sorted by expiry ascending with nulls last, then location code = FEFO). Flow: scan location → scan product (must match a remaining line, otherwise error "สินค้าไม่ตรงกับออเดอร์") → qty (default = remaining at that location, capped) → `pick_item`. If the scanned lot is not the earliest-expiring available, show a yellow warning with a "ยืนยัน" step (do not block). Progress bar; when complete → button to pack.
- **Pack screen** `/pack`: scan the order QR (`O-…` from the packing slip) → shows the items and photo capture → "แพ็กแล้ว". Large UI for a packing table.
- **Ship**: `/ship` batch screen: scan the order QR, then the carrier tracking barcode → `mark_shipped`. Lists the orders shipped in this session.
- **Print:** `/orders/print/pick-list?ids=…` (A4, grouped by order or consolidated by location; sorted by location code; checkbox column) and `/orders/[id]/packing-slip` (A4 or 100×150 mm preset: merchant name, order no, order QR, items, qty, note; **no** prices).
- **Returns** `/returns`, `/returns/new`: optional scan of the order QR to prefill → per item qty + condition (good/damaged) + location → `receive_return`.
- **Reports:** `/reports/orders`, `/reports/sla`, `/reports/returns` with charts and Excel export (same export rules as Phase 2, `log_export`).
- Dashboard: add order KPI cards and an overdue list, live via `orders` realtime.

---

## D. Tests
- **DB:** every RPC: happy path + every error code + FORBIDDEN for customer/anon; transition matrix 5×5; reserved/available math with several open orders; cancel from pending releases the reservation; cancel from picking moves units to RECEIVING with `unpick` movements; unpick returns to the original location; `PICK_INCOMPLETE`; `PHOTO_REQUIRED` toggled by setting; `register_order_photo` denied to `authenticated`; `PHOTO_LIMIT`; `RETURN_EXCEEDS_SHIPPED`; damaged returns go to DAMAGED and are excluded from available; `compute_sla_due` around 13:59/14:00 Bangkok and around UTC midnight; RLS (customer A sees own orders only, cannot update status via REST); `tests.assert_ledger_consistent()` after every file; reports on fixtures.
- **Concurrency:** (1) available = 10, **20 parallel `create_order` for qty 1** → exactly 10 succeed, 10 `INSUFFICIENT_AVAILABLE`. (2) Two parallel `import_orders` competing for the same SKU → total reserved never exceeds available. (3) Parallel `pick_item` on the same line exceeding qty → `OVER_PICK`, never picked_qty > qty. (4) Parallel `mark_packed` + `cancel_order` on the same order → exactly one wins, and the final state is consistent. Run 3× in a row.
- **Unit:** SLA helper (if mirrored in TS), carrier list, compression helper (dimension math), key regex, presign param builder (mock S3 client).
- **E2E:** create order (available shown) → pick via typed scans including a wrong-product scan error → upload a fixture photo (`setInputFiles`) → pack → ship → dashboard counts update live in a second context → order detail shows the photo (presigned GET works). Cancel a picking order → stock back in RECEIVING. Return with one good + one damaged unit → stock and DAMAGED updated. Import orders fixture with one invalid SKU → errors; fixed → success. Customer A cannot open `/orders` (staff area).

## Stop and ask the owner
- R2 setup (B1). The proof-photo retention period (B1.4). Whether packing photos are mandatory (default yes).

## Phase-specific acceptance
- Overselling is impossible under the concurrency tests (3 consecutive green runs).
- A photo upload with a forged larger file (bypass the client, PUT directly with a different Content-Length) is rejected (write this as an integration test against the dev bucket).
