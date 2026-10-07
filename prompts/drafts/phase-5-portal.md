# Phase 5 — Merchant portal and public parcel tracking

## Role and ground rules
You are a senior full-stack engineer continuing a warehouse fulfillment system. The owner is a Thai beginner: explain in simple Thai, write code/docs in English, UI in Thai.

Before doing anything:
1. Read `CLAUDE.md`, `PLAN.md`, **`docs/STANDARDS.md`**, all `docs/phase-*-report.md` and `docs/phase-*-review.md`.
2. Check the repo state and run `npm run check`. If the previous phase is not green, stop and report.
3. Make a task list. Work in order. Commit after each task. Work autonomously until DoD; stop only for **Stop and ask** items.

## Goal
1. **Merchant portal** (role `customer`): each merchant sees only their own stock, movements, orders (live status), proof photos, returns and monthly summary, and can export them. Read-only.
2. **Public tracking** (no login): a buyer opens `/track/<tracking_code>` or types the code and sees a minimal, masked status timeline.

Isolation between merchants is the #1 requirement of this phase. Assume an attacker has a valid customer login and calls the REST API directly.

## Owner decision assumed
Both (ก) merchant portal and (ข) public tracking are built. If the owner later says one is not needed, it can be hidden by a setting (`app_settings.public_tracking_enabled`, default true).

---

## A. Database

### A1. Portal functions (security definer, `set search_path = ''`, **customer role only**, always filtered by `private.current_customer_id()`, which is never taken from a parameter)
- `portal_movements(p_from, p_to, p_product_id null, p_cursor bigint, p_limit int)` → `id, created_at, sku, product_name, movement_type, qty_change, lot_no, expiry_date, reference_type, reference_label` (receipt no / order no / return no). **Excludes** `actor_id`, `reason`, `location_id` and internal notes.
- `portal_stock_card(p_product_id, p_from, p_to)` → same shape as `report_stock_card` but without location/actor/reason. `NOT_FOUND` if the product is not theirs (same error as non-existent, so existence is not revealed).
- `portal_monthly_summary(p_month date)` → `{ units_received, receipts, orders_created, orders_shipped, units_shipped, returns, units_returned_good, units_returned_damaged, ending_units, ending_skus }` (Bangkok month boundaries).
- `portal_serial_lookup(p_serial_no text)` → for the merchant's own products only: product, status, received date, order_no it shipped in + shipped date, returns. **No** locations or actor names. Not theirs → `NOT_FOUND`. Portal page `/portal/serials` (search box + history timeline) for warranty questions.
- `portal_dashboard()` → `{ skus_with_stock, total_units, low_stock_count, orders_today_by_status, overdue_orders, returns_this_month }`.
- Revoke from public/anon. Grant to authenticated. Every function raises `FORBIDDEN` when `current_app_role() <> 'customer'`.

### A2. Public tracking
- `public.track_lookup(p_code text) returns jsonb`: **executable only by `service_role`** (revoke from public, anon, authenticated). Validates the format `^[0-9A-HJKMNP-TV-Z]{12}$` after uppercasing. Returns null when not found or when `public_tracking_enabled` is false. Otherwise returns **only**: `status`, timeline timestamps (created, picking_started, packed, shipped, cancelled), `carrier`, `carrier_tracking_no`, merchant **display name** (`customers.name`), and `recipient_name_masked` (first character + `●●●`, done in SQL). **Never** phone, address, items, prices, internal ids, or the order_no.
- Rate limiting table `public.rate_limits(bucket text, window_start timestamptz, count int, pk(bucket, window_start))` (service-role only) + `private.rate_limit_hit(p_bucket text, p_limit int, p_window interval) returns boolean` (atomic `insert … on conflict do update set count = count + 1 returning count`). A cleanup of rows older than 1 day runs inside the function with ~1% probability or via pg_cron (choose one, document it).

### A3. PDPA retention (built but **disabled** until the owner decides)
- `app_settings.recipient_data_retention_days` = null (disabled).
- `private.anonymize_old_orders()` → for orders `shipped`/`cancelled` older than N days: replaces the recipient name/phone/address with `'[ลบแล้ว]'`/null, and writes an audit row per order (`action 'UPDATE'`, `new_data` without personal data). Schedule it daily with `pg_cron` at 03:00 Bangkok (20:00 UTC). It does nothing when the setting is null.

## B. App

### B1. Portal (`(portal)` layout: role customer; header with merchant name, bell, sign out; mobile-friendly nav)
- `/portal`: dashboard cards from `portal_dashboard`, low-stock list, recent orders (live).
- `/portal/stock`: per product: on_hand, reserved, available, damaged; expandable lots with expiry (highlight expiring within 30 days); search; export.
- `/portal/products/[id]`: stock card (`portal_stock_card`) with a date range + export. A product that is not theirs → `notFound()` (404, not 403).
- `/portal/movements`: `portal_movements` with filters + "โหลดเพิ่ม" + export.
- `/portal/orders`: list + filters + search, live status via realtime (`orders` table, RLS-filtered). `/portal/orders/[id]`: timeline, items, carrier + tracking no, proof photos via `getPhotoUrls` (presigned GET; RLS decides visibility), a copyable public tracking link `NEXT_PUBLIC_APP_URL/track/<code>` for them to send to their buyer. Another merchant's order id → 404.
- `/portal/returns`: list + detail.
- `/portal/reports/monthly`: month picker, summary cards, comparison with the previous month, export (one sheet per section).
- Every portal export calls `log_export` and is **capped and scoped by RLS/portal functions**. Never accept `customer_id` from the client anywhere in the portal.

### B2. Public tracking
- `/track` (form) and `/track/[code]` (direct link). Both use a **server-side** handler: compute `bucket = 'track:' + HMAC_SHA256(TRACKING_IP_HMAC_SECRET, client_ip)` (never store raw IPs; read the IP from the platform header your deployment target documents, falling back safely), limit **10 per minute and 100 per day** per bucket, plus a global limit of 2000/min. When limited → Thai message "ค้นหาบ่อยเกินไป กรุณารอสักครู่" with HTTP 429.
- Calls `track_lookup` through the admin client (comment why). Not found / invalid / disabled → the **same** response and the same timing class ("ไม่พบข้อมูลพัสดุ"); do not reveal which case it was.
- Page: Thai status timeline (สร้างออเดอร์ → กำลังเตรียมสินค้า → แพ็กแล้ว → ส่งแล้ว / ยกเลิก), carrier + tracking number with a link to the carrier's public tracking page (a map of carrier → URL template), masked recipient name, merchant name.
- Headers for `/track/*`: `X-Robots-Tag: noindex, nofollow`, `Referrer-Policy: no-referrer`, `Cache-Control: no-store`. A minimal layout with no staff navigation and no Supabase client in the browser.
- Add `TRACKING_IP_HMAC_SECRET` to env (owner generates it with a command you give them that does not echo it to a shared place, e.g. `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`, and pastes it into `.env.local` themselves).

### B3. Privacy notice
- `/privacy` (Thai): a template privacy notice covering what data is collected (merchant users' accounts, recipient data for shipping, proof photos), purpose, retention, rights, and contact. Mark it clearly as **"ร่าง: เจ้าของต้องตรวจสอบ/ปรึกษาผู้เชี่ยวชาญก่อนใช้จริง"**. Link it in the portal footer and on the tracking page.

## C. Tests
- **DB (isolation is the priority):** for **every** portal function and every customer-readable table: customer A cannot get any SHOP-B data by passing SHOP-B ids (product ids, order ids, cursors); staff/admin/anon → FORBIDDEN on portal functions; `portal_movements` output contains no forbidden columns (assert the jsonb keys); `track_lookup` not executable by anon/authenticated; masked output contains no phone/address/items; disabled setting → null; `rate_limit_hit` counts atomically and resets per window; `anonymize_old_orders` no-op when null, anonymizes when set, and writes audit.
- **Concurrency:** 50 parallel `rate_limit_hit` on one bucket with limit 10 → exactly 10 true.
- **Unit:** HMAC bucket builder, masking (Thai names, 1-char names, empty), carrier URL templates, IP header parsing.
- **E2E:**
  1. Customer A: dashboard, stock, stock card, movements, orders (live status change when staff packs in another context), order detail with photo, monthly report, Excel export (file contains only SHOP-A SKUs).
  2. Customer A opens the URL of a SHOP-B order/product → 404.
  3. Public `/track/<valid>` shows the masked timeline; an invalid code shows "ไม่พบข้อมูลพัสดุ"; 11 rapid requests → the 11th returns the rate-limit message.
  4. The tracking page HTML contains no recipient phone/address (assert on page content).

## Stop and ask the owner
- `TRACKING_IP_HMAC_SECRET` setup.
- Recipient data retention days (or keep it disabled).
- Remind them that the privacy notice is a draft that needs their review.

## Phase-specific acceptance
- A written **isolation proof** in the report: a table listing each customer-reachable table/function and the test file/assertion that proves cross-merchant access is denied.
