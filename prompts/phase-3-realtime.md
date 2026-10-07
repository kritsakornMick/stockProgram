# Phase 3 — Real-time stock, live dashboards (staff + brand owner), alerts, PWA, demo readiness

## Role and ground rules
You are a senior full-stack engineer continuing a warehouse fulfillment system. The owner is a Thai beginner. Explain things to them in simple Thai. Write code and docs in English, and the UI in Thai.

Before doing anything:
1. Read `CLAUDE.md`, `PLAN.md`, **`docs/STANDARDS.md`**, **`docs/REQUIREMENTS.md`**, every `docs/phase-*-report.md` and every `docs/phase-*-review.md`.
2. Check the repo state and run `npm run check`. If Phase 2 is not green, stop and report.
3. Make a task list. Work in order and commit after each task. Work autonomously until the Definition of Done. Stop only for **Stop and ask** items.

## Goal
When stock changes on one device, every open screen that shows that number updates within about 2 seconds without a reload. A screen must **never show a stale number after a network drop.**
- Staff get a live dashboard with low-stock, near-BBD and pending-document alerts.
- The **brand owner logs in and sees its own live dashboard**. The client explicitly asked for an "automation dashboard, real-time report solution" **[T]**.
- The app installs to a phone home screen (PWA, NFR-13).
- This is the **last phase before the 20 Oct demo**, so finish with a rehearsable demo.

## ⚡ Context and deadline
- **Confidentiality:** the first client is a large pet-food brand owner. Its name is in `docs/private/`. **Never read `docs/private/` and never write the client's name anywhere.**
- **Deadline:** this phase must be done by **16 Oct 2026**, so the owner can rehearse on 17 Oct.
- **If time runs short,** defer in this order and list each item in the report:
  1. the warehouse selector;
  2. the notification dropdown polish;
  3. the dev debug panel.
- **Never defer:** realtime correctness, RLS, tests, or any **[T]** item.

## Owner decisions (state these in the report)
These are the reviewer's Phase 2 confirmations:
- **FEFO deviation:** a non-FEFO pick is judged per **lot**, not per location.
- **Damaged serials:** a damaged serial stays `in_stock` but sits in the DAMAGED location.
- **Client report dates:** they follow the document dates.

---

## Task 0 — Phase 2 review follow-ups (do first, one commit each)
1. Read `docs/phase-2-review.md` and fix every MAJOR and MINOR item exactly as described there.
2. Commit the reviewer's pending files as `docs: phase 2 review and phase 3 prompt`:
   - `docs/phase-2-review.md`
   - this prompt
   - `prompts/README.md`
   - the removal of `prompts/drafts/phase-3-realtime.md`
3. Check that `git status` lists nothing under `docs/private/`.

---

## A. Database
1. **Realtime publication**
   - Add `public.stock_levels` to the `supabase_realtime` publication. Check first whether it is already there.
   - Also add `public.inbound_receipts` and `public.outbound_issues`, so document lists and dashboards refresh.
   - Do **not** add `stock_movements`. It is high volume, so feeds re-fetch instead.
   - Realtime respects RLS. Verify in a test that a customer receives no change events for another customer's rows.
2. **Notifications tables**
   - `public.notifications`: `id uuid pk`, `audience text check (audience in ('staff','customer'))`, `customer_id uuid null` (required when the audience is customer), `type text` (`low_stock`, `expired_stock`), `title`, `body`, `payload jsonb`, `created_at`.
   - `public.notification_reads`: `(notification_id, user_id, read_at)` with `pk(notification_id, user_id)`.
   - RLS:
     - staff select `audience = 'staff'`;
     - a customer selects `audience = 'customer' and customer_id = current_customer_id()`;
     - users insert and delete only their **own** `notification_reads` rows;
     - no client writes on `notifications`.
   - Add `notifications` to the realtime publication.
3. **Low-stock logic inside `private.apply_movement`**
   - Replace the function in a new migration. Keep its behaviour otherwise identical, and keep every Phase 2 DB test green.
   - After the update, compute the product's sellable total before and after the movement. Sellable means storage + receiving location kinds.
   - Create a notification when `reorder_point > 0` and `before > reorder_point` and `after <= reorder_point`:
     - one staff notification;
     - one customer notification for the product's customer.
   - Title: "สินค้าใกล้หมด: <material code>". The body states the remaining EA.
   - Staying below the reorder point creates no repeat. Going back above it and then below creates a new one.
4. **Dashboard read functions** (`security invoker`, staff only; "today" means the Bangkok date)
   - `dashboard_stock_kpis(p_warehouse_id default null)` returns:
     - `active_skus_with_stock`
     - `total_units_ea`
     - `low_stock_count`
     - `near_expiry_lots` (BBD ≤ 30 days, on hand > 0)
     - `expired_lots_on_hand`
     - `receipts_today`
     - `units_received_today`
     - `units_issued_today`
     - `open_receipts_with_discrepancy`
     - `open_issues_missing_delivery_info`
   - `dashboard_movements_daily(p_days default 30, p_warehouse_id default null)` returns one row per Bangkok date, including zero days, with EA in and EA out.
   - `low_stock_products(p_limit default 50)` returns product, customer, available and reorder point, ordered by `available - reorder_point`.
   - `expiring_lots(p_days default 30, p_limit default 50)` returns product, customer, lot, BBD, days left, on hand and location count. Already-expired lots come first.
   - `recent_movements(p_limit default 20)` returns time, type, material code, ± EA, location, document number and actor name.
5. **Brand-owner portal functions [T] FR-92**
   - All are `security definer`, use `current_customer_id()` only (the caller passes no customer id), raise `FORBIDDEN` for non-customers, and are granted to authenticated.
   - `portal_kpis()` returns: total EA on hand, SKUs with stock, lots near BBD (≤ 30 days), expired lots, EA received this week, EA issued this week, and open documents.
   - `portal_stock(p_search, p_cursor, p_limit)` returns per material code and lot: description, BBD, days left, EA, and the pack display ("12 CS + 5 EA"). Locations are hidden; the customer does not need them.
   - `portal_documents(p_from, p_to, p_kind, p_cursor, p_limit)` lists the customer's receipts and issues: doc number, type, invoice / delivery doc number, activity, dates, status and total EA.
   - `portal_client_movements(p_from, p_to, p_activity_ref)` uses the same output as `report_client_movements`, for the caller's own customer only. Reuse the Phase 2 logic; do not duplicate it.
   - DB tests:
     - customer A never sees B's data;
     - staff and anon get `FORBIDDEN`;
     - an inactive customer gets `FORBIDDEN`.

## B. App

### B1. Realtime hook (`src/lib/realtime/use-live-query.ts`)
`useLiveQuery({ key, fetcher, subscriptions })` behaves like this:
- `fetcher` is a server action. The initial data comes from the server component, so there is no flash of empty content.
- `subscriptions` is a list of `{ table, filter? }`, subscribed as `postgres_changes` with event `*`.
- **On any change event:**
  - debounce 300 ms, then refetch;
  - never run two fetches at once;
  - if events arrive during a fetch, run exactly one follow-up fetch after it.
- **On `SUBSCRIBED`, including a re-subscribe after a reconnect:** refetch.
- **On `CHANNEL_ERROR`, `TIMED_OUT` or `CLOSED`:**
  - set the status to `reconnecting`;
  - show a small Thai badge "กำลังเชื่อมต่อใหม่…";
  - retry with exponential backoff from 1 s up to 30 s.
- **On window focus or `visibilitychange` to visible:** refetch if the last fetch is older than 5 s.
- **Access token:** the Realtime client must use the user's current access token across refreshes. Check how the installed supabase-js handles `realtime.setAuth`, and do what its docs say.
- **Cleanup:**
  - call `removeChannel` on unmount;
  - avoid duplicate channels under StrictMode by using a unique channel name per mount.
- **API:** expose `{ data, status, lastUpdatedAt, refetch }`, and show "อัปเดตล่าสุด HH:mm:ss" in the UI.

### B2. Pages that become live
- `/stock` and its totals
- `/products/[id]`: the stock tab and the Stock Card
- `/receiving/[id]`: the lines and the reconciliation panel
- `/issues/[id]`
- `/receiving` and `/issues` lists
- `/reports/client`: an "อัปเดตอัตโนมัติ" toggle, on by default

### B3. Staff dashboard `/dashboard`
- **Layout:** follow `docs/DESIGN.md`. The dashboard must not look like a generic AI template:
  - dense, readable cards;
  - real numbers;
  - no decorative gradients or emoji.
- **Warehouse selector:** all warehouses, or one.
- **KPI cards** from `dashboard_stock_kpis`.
  - Every card links to the filtered list behind it. For example, "ใกล้หมดอายุ 3 ล็อต" opens `/stock?bbdWithin=30`.
- **Sections:**
  - **ใกล้หมด** (low stock);
  - **ใกล้หมดอายุ / หมดอายุ** (expiring lots, with expired rows red);
  - **เอกสารค้าง**: open receipts with discrepancies, and open issues still missing a delivery doc or date;
  - **ความเคลื่อนไหวล่าสุด** (recent movements feed).
- **Chart:** EA in vs out over the last 30 days.
  - Use Recharts with two series and Thai date ticks.
  - Label the axes, provide an empty state, and use no pie or 3D charts.
- **Live updates:** everything uses `useLiveQuery`, subscribed to `stock_levels`, `inbound_receipts` and `outbound_issues`. As a safety net, also refetch every 60 s.

### B4. Brand-owner dashboard `/portal` [T]
Replace the Phase 1 product-only portal with a live dashboard:
- **KPI cards** from `portal_kpis`.
- **"สต็อกของฉัน":** a table of stock by material code and lot, with BBD highlighting, search and Excel export (the Stock Amount Report layout).
- **"เอกสารรับ/ส่ง":** a table of receipts and issues with invoice and delivery doc numbers.
- **"Stock Movement Report":** a tab with the date presets and Excel export, from `portal_client_movements`.
- **Live updates:** the page refreshes via realtime on `stock_levels`.
  - RLS already limits which rows the customer receives.
  - Only `stock_levels` events trigger a refetch of the portal functions.
- **Read-only:** no edit controls exist anywhere in the portal.
- **Exports:** go through the same export service, with `log_export`.

### B5. Notifications
- A bell in the header for staff and customers, showing the unread count, live via realtime.
- The dropdown has "อ่านทั้งหมด" and a link to the product.
- The product list shows a "ใกล้หมด" badge.

### B6. PWA (NFR-13)
Follow the PWA guide in the **installed** Next.js docs.
- **Manifest** (`app/manifest.ts`):
  - name "Pinnacle Express", short_name "Pinnacle";
  - `display: standalone`, theme and background colours from DESIGN.md;
  - icons at 192, 512 and maskable 512, generated from `public/brand/mark.svg`;
  - `start_url: /`.
- **Apple support:** add an apple-touch-icon and the iOS meta tags.
- **Service worker:** add one only if the docs require it for installability.
  - It must **not** cache pages, API responses or Supabase traffic.
  - It may cache only static icons.
- **Offline banner:** when the browser goes offline, show "ไม่มีอินเทอร์เน็ต — ระบบต้องออนไลน์เพื่อให้ยอดสต็อกถูกต้อง" and disable every stock-changing button until it is back online.
- **CSP:** keep it valid. Update `connect-src` / `worker-src` only as far as needed, and explain why in the report.

### B7. Demo readiness [T]
- **`npm run demo:prepare`** (dev guard):
  - is idempotent and runs the seed if needed;
  - creates a **fresh** open receipt with an expected list (new `INV-DEMO-…` number) and a fresh open issue, so every rehearsal starts clean;
  - prints the document numbers and the material codes to scan.
  - It never deletes ledger rows.
- **`docs/DEMO.md`**, in Thai: a 10-minute presentation script covering:
  - login with MFA;
  - the staff dashboard;
  - receiving against an invoice with a short line;
  - FEFO issue;
  - **two screens side by side: staff issues stock and the brand-owner portal updates live**;
  - the client report and Excel export;
  - installing the app on a phone;
  - a fallback plan for when the internet fails (screenshots in `docs/screenshots/phase-3/`).
- **Phone access:** check that the demo runs from a phone on the same Wi-Fi over HTTPS, using the README method from Phase 2. Write the exact steps in DEMO.md.

## C. Tests
- **DB:**
  - notification once on a downward crossing, none when already below, and again after going above and back below;
  - notification isolation per customer;
  - `notification_reads` limited to the user's own rows;
  - KPI and expiring-lot functions are correct on fixtures, including "today" across UTC midnight;
  - the daily series includes zero days;
  - portal function isolation;
  - every Phase 2 test still green.
- **Unit:**
  - the debounce/coalescing scheduler (fake timers): 10 events in 100 ms give 1 fetch, and an event during a fetch gives exactly 1 follow-up fetch;
  - the backoff sequence;
  - the online/offline state helper.
- **E2E (two browser contexts):**
  1. Staff A on `/stock`. Staff B receives 3 CS. A shows the new number within 3 s, without a reload.
  2. A goes offline (`setOffline(true)`). B adjusts stock. A goes back online. Within 10 s A shows the correct number and the badge disappears. While offline, A's stock buttons are disabled and the offline banner shows.
  3. Customer BRAND-DEMO on `/portal` sees the KPI change live when staff issues stock.
     - A SHOP-A customer's page does not change.
     - Assert the absence of a refetch, or no event frame, for the other customer.
  4. Low stock: drop a product below its reorder point. The bell count increments live for staff and for that product's customer only.
  5. The portal Excel export downloads and contains only the customer's own rows.
  6. `/manifest.webmanifest` is valid and the icons load.
- **Concurrency:** still green, 3 runs.

## Stop and ask the owner
- Nothing expected.

## Phase-specific acceptance
- **Leak check:** with the dashboard open for 10 minutes while a script makes changes, there is no channel duplication (dev-only `getChannels().length` readout) and there are no console errors.
- **Screenshots** of every new or changed page, desktop and Pixel 7, saved to `docs/screenshots/phase-3/`:
  - staff dashboard;
  - portal dashboard;
  - notifications;
  - offline banner;
  - installed-PWA look.
- **REQUIREMENTS.md:** the status column is updated.
- **`docs/phase-3-report.md`** (Thai owner notes) says:
  - exactly what to show on 20 Oct;
  - what is **not** built yet (orders, picking, packing, mail-out, billing, consumer DB), so the owner can present those as the roadmap.
