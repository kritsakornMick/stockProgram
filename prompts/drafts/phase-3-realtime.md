# Phase 3 — Real-time updates, dashboard, low-stock alerts

## Role and ground rules
You are a senior full-stack engineer continuing a warehouse fulfillment system. The owner is a Thai beginner: explain in simple Thai, write code/docs in English, UI in Thai.

Before doing anything:
1. Read `CLAUDE.md`, `PLAN.md`, **`docs/STANDARDS.md`**, all `docs/phase-*-report.md` and `docs/phase-*-review.md`.
2. Check the repo state and run `npm run check`. If the previous phase is not green, stop and report.
3. Make a task list. Work in order. Commit after each task. Work autonomously until DoD; stop only for **Stop and ask** items.

## Goal
When stock changes on one device, every open screen that shows that number updates within ~2 seconds without a reload, **and never shows a stale number after a network drop.** Staff get a live dashboard and low-stock notifications.

---

## A. Database
1. Add `public.stock_levels` to the `supabase_realtime` publication (check whether it is already present first). Do **not** add `stock_movements` (high volume; the dashboard feed re-fetches instead).
2. `public.notifications`: `id uuid pk`, `audience text check (audience in ('staff','customer'))`, `customer_id uuid null` (required when audience = customer), `type text` (`low_stock`, later more), `title text`, `body text`, `payload jsonb`, `created_at`. Plus `public.notification_reads(notification_id, user_id, read_at, pk(notification_id, user_id))`.
   - RLS: staff select `audience='staff'`; customer select `audience='customer' and customer_id = current_customer_id()`. Users insert/delete only their **own** `notification_reads` rows. No client writes on `notifications`.
   - Add `notifications` to the realtime publication.
3. **Low-stock trigger logic** inside `private.apply_movement` (amend it with a new migration that replaces the function; keep its behavior otherwise identical):
   - After the update, compute the product's storage total (storage + receiving kinds) **before** and **after** this movement (`after - qty_change` = before, for those location kinds only).
   - If `reorder_point > 0` and `before > reorder_point` and `after <= reorder_point` → insert one staff notification and one customer notification for the product's customer (Thai title "สินค้าใกล้หมด: <SKU>", body with the remaining qty). Crossing back above and below again creates a new one; staying below does not spam.
4. Dashboard read functions (`security invoker`):
   - `dashboard_stock_kpis(p_warehouse_id uuid default null)` → `{ active_skus_with_stock, total_units, low_stock_count, receipts_today, units_received_today, movements_today }` ("today" = Bangkok date).
   - `dashboard_movements_daily(p_days int default 30, p_warehouse_id uuid default null)` → one row per Bangkok date (including zero days via `generate_series`) with units in / units out.
   - `low_stock_products(p_limit int default 50)` → product, customer, available, reorder_point, ordered by `available - reorder_point`.
   - `recent_movements(p_limit int default 20)` → staff only.

## B. App

### B1. Realtime hook (`src/lib/realtime/use-live-query.ts`)
A reusable hook `useLiveQuery({ key, fetcher, subscriptions })`:
- `fetcher` is a server action returning fresh data. The initial data comes from the server component (no flash of empty content).
- `subscriptions`: list of `{ table, filter? }` (postgres_changes, event `*`).
- On any event → debounce 300 ms → refetch (coalesce bursts; never run two fetches concurrently; if events arrive during a fetch, run exactly one more fetch after it).
- On channel status `SUBSCRIBED` (including **re-subscribe after reconnect**) → refetch, to cover events missed while disconnected.
- On `CHANNEL_ERROR` / `TIMED_OUT` / `CLOSED` → set `status = 'reconnecting'`, show a small Thai badge "กำลังเชื่อมต่อใหม่…", retry with exponential backoff (1s → 30s max).
- On `window` focus and `visibilitychange` → visible: refetch if the last fetch is older than 5s.
- Ensure the Realtime client uses the user's current access token (check how the installed supabase-js handles `realtime.setAuth` on token refresh; implement what the docs say).
- Cleanup: `supabase.removeChannel(channel)` on unmount. **No duplicate channels under React StrictMode** (unique channel names per mount + cleanup; verify via a dev-only counter or test).
- Expose `{ data, status, lastUpdatedAt, refetch }`. Show "อัปเดตล่าสุด HH:mm:ss" in the UI.

### B2. Pages that become live
- `/stock`, the `/products/[id]` stock tab, `/receiving/[id]` lines, and `/portal` product table (customer sees their own changes live).

### B3. Dashboard `/dashboard` (staff)
- Warehouse selector (all / each).
- KPI cards from `dashboard_stock_kpis`.
- Low-stock table (link to product).
- Recent movements feed (time, type badge, SKU, ±qty, location, actor name).
- Chart: units in vs out, last 30 days (Recharts, two series, Thai date ticks, accessible colors, tooltip, empty state). Follow the dataviz rules: label axes, no 3D or pie.
- Everything live via `useLiveQuery` (subscribe to `stock_levels`; also refetch the feed/KPIs every 60 s as a safety net).

### B4. Notifications
- Bell in the header (staff + customer) with an unread count, live via realtime on `notifications`. Dropdown list, "อ่านทั้งหมด", a link to the product.
- `/admin/settings`: nothing new. `reorder_point` is already editable on the product form; make sure the product list shows a "ใกล้หมด" badge.

## C. Tests
- **DB:** notification created exactly once when crossing the threshold downward; not created when already below; created again after going above and back below; customer A sees only their notifications; `notification_reads` own-only; KPI functions return correct numbers for fixtures (today in Bangkok across UTC midnight); daily series includes zero days.
- **Unit:** the debounce/coalescing scheduler (pure function, fake timers): 10 events in 100 ms → 1 fetch; an event during a fetch → exactly 1 follow-up fetch; backoff sequence.
- **E2E (two browser contexts):**
  1. Context A (staff) on `/stock`. Context B (staff) receives 3 units. A shows the new number within 3 s **without reload**.
  2. Offline resilience: A `context.setOffline(true)` → B adjusts stock → A `setOffline(false)` → within 10 s A shows the correct number (refetch on resubscribe/focus) and the badge disappears.
  3. Customer A on `/portal` sees their product update live when staff receives it. Customer B's page does **not** change and receives no event for SHOP-A (assert via the network/WebSocket frames or the absence of a refetch).
  4. Low-stock: drop a product below its reorder point → the bell count increments live for staff and for that product's customer only.
- **Concurrency:** still green.

## Stop and ask the owner
- Nothing expected.

## Phase-specific acceptance
- Leave the dashboard open for 10 minutes while E2E or a script makes changes: no memory growth from duplicated channels (check the channel count via `supabase.getChannels().length` in a dev-only debug panel), no console errors.
