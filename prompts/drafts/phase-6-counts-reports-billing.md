# Phase 6 — Stock counts, deep reports, merchant billing

## Role and ground rules
You are a senior full-stack engineer continuing a warehouse fulfillment system. The owner is a Thai beginner: explain in simple Thai, write code/docs in English, UI in Thai.

Before doing anything:
1. Read `CLAUDE.md`, `PLAN.md`, **`docs/STANDARDS.md`**, all `docs/phase-*-report.md` and `docs/phase-*-review.md`.
2. Check the repo state and run `npm run check`. If the previous phase is not green, stop and report.
3. Make a task list. Work in order. Commit after each task. Work autonomously until DoD; stop only for **Stop and ask** items.

## Goal
1. **Stock counts** (full or cycle counts) with blind counting, correct variance even while the warehouse keeps working, and admin approval.
2. **Deep reports:** count variance & accuracy, aging/dead stock, expiring lots, staff productivity, audit log viewer, export log.
3. **Merchant billing:** configurable rates per merchant, monthly invoice drafts computed from the ledger, admin finalization, printable invoice.

## Owner decisions assumed (rates are placeholders; ask the owner, see Stop and ask)
Fees, all optional per merchant: storage per unit per day, receiving per unit, pick/pack per order, extra item per order beyond the first, return per unit, monthly minimum. Prices exclude VAT; VAT rate from `app_settings.vat_rate` (default 7).

---

## A. Stock counts

### A1. Tables
- `public.stock_counts`: `id`, `count_no` (`SC-YYYYMMDD-####`), `warehouse_id`, `scope jsonb` (`{type:'all'}` or `{type:'locations', location_ids:[…]}` or `{type:'products', product_ids:[…]}`), `status text check in ('open','submitted','approved','cancelled')`, `blind boolean default true`, `note`, `created_by/at`, `submitted_by/at`, `approved_by/at`, `cancelled_by/at`.
- `public.stock_count_lines`: `id`, `count_id`, `product_id`, `location_id`, `lot_id null`, `counted_qty int check >= 0`, `system_qty_at_count int`, `counted_at timestamptz`, `counted_by`, `recount_of uuid null`, `unique nulls not distinct (count_id, product_id, location_id, lot_id) where not superseded` (model recounts with a `superseded boolean`).
- RLS: staff select. Writes via RPCs only. **Blind counting:** while `status = 'open'`, staff must not see `system_qty_at_count`. Expose lines to staff through a `security invoker` view that nulls this column when the count is open and blind, and revoke direct select of that column (column-level grant) from `authenticated`. Admin sees it through a separate admin-only function.

### A2. Variance rule (this is the subtle part; implement exactly)
Counting happens while orders keep moving stock. For each line:
- At submit-line time, record `system_qty_at_count = current on_hand` for that (product, location, lot) and `counted_at = now()`, inside the same transaction.
- At **approval**, the adjustment is
  `delta = counted_qty − system_qty_at_count`
  and is applied to the *current* stock (movements that happened after `counted_at` are already reflected in the current on_hand, and the physical count was taken before them). Apply `delta` with movement type `count`, reason `'stock count ' || count_no`, and reference the count. If applying it would make on_hand negative, approval fails with `COUNT_CONFLICT` naming the line, and the admin must recount that line.
- Write this rule and a worked example as a comment at the top of the approval function and in `docs/stock-count.md`.

### A3. RPCs (security definer, idempotent)
- `create_stock_count(p_warehouse_id, p_scope, p_blind, p_note, key)`: staff. Only one open count per location at a time (`COUNT_ALREADY_OPEN`).
- `submit_count_line(p_count_id, p_product_id, p_location_id, p_lot_id, p_counted_qty, key)`: staff; count `open`; location within scope; product/lot rules as in receiving; re-submitting the same line supersedes the previous line (recount) and keeps the history.
- `submit_stock_count(p_count_id, key)`: staff → `submitted`. Locations in scope with system stock but **no** counted line are reported back as "not counted"; the caller must confirm that they are zero by sending them explicitly (`UNCOUNTED_LINES` with the list unless `p_confirm_uncounted_zero = true`, in which case they become lines with counted 0).
- `approve_stock_count(p_count_id, key)`: **admin aal2**. Applies all deltas in one transaction (lock the stock rows in deterministic order) → `approved`. No partial approval.
- **Serial products are counted by scanning serials**, not by typing a qty. `submit_count_line` gains `p_serials text[]` (counted_qty = its length). At approval the variance is **per serial**:
  - serials expected at the location (in_stock there at count time) but not scanned → `lost` (`lost` event)
  - serials scanned but recorded elsewhere → moved here (`counted` event + a transfer)
  - unknown serials → `found` (created)
  - The variance report lists missing / unexpected serials by number. The serial invariant must hold after approval.
- `cancel_stock_count(p_count_id, p_reason, key)`: admin, only `open`/`submitted`.
- `report_count_variance(p_count_id)` (admin): per line `system_qty_at_count`, `counted_qty`, `delta`, `abs_delta`; summary: lines, lines with zero variance, **accuracy % = zero-variance lines / lines**, units over, units short.

### A4. UI
- `/counts`: list, new count (warehouse + scope picker + blind toggle).
- `/counts/[id]/scan` (mobile-first): scan location → scan product (lot if tracked) → enter counted qty → save; shows the lines counted at this location; **never shows the system qty when blind**; "นับใหม่" for recounts.
- `/counts/[id]`: progress (locations counted / total), submit (with the uncounted confirmation flow), admin review table with variance highlighting, approve (confirm dialog with the totals), cancel. Print the variance sheet.

## B. Reports (all `security invoker` or staff/admin-checked definer as noted, Excel export with `log_export`)
- `report_aging(p_warehouse_id, p_customer_id)`: per product × location with on_hand > 0: last inbound date, last outbound (pick) date, days since last movement, bucket `0–30 / 31–60 / 61–90 / 90+`. Summary per bucket (SKUs, units).
- `report_expiring(p_days int, p_warehouse_id, p_customer_id)`: lots with on_hand > 0 and `expiry_date <= today + p_days` (Bangkok), including already-expired lots (flagged), sorted by expiry.
- `report_staff_productivity(p_from, p_to, p_warehouse_id)` (admin): per actor per Bangkok day: receipts lines, units received, pick lines, units picked, orders packed, orders shipped, adjustments count, **active hours** (distinct Bangkok hours with any movement or status change), picks per active hour. Wrong-product scans are not stored server-side, so do not invent an error rate; list it under Proposed additions (it would need a scan-event log).
- `/admin/audit`: audit log viewer (admin): filters table/action/actor/date/record id, JSON diff view (old vs new, changed keys highlighted), keyset pagination. Export rows are listed with their report name + params.
- Reports index page `/reports` linking every report, each with a one-line Thai explanation of the question it answers.

## C. Billing

### C1. Tables
- `public.billing_rates`: `id`, `customer_id`, `effective_from date not null`, `storage_per_unit_day numeric(12,4) default 0`, `receive_per_unit numeric(12,2) default 0`, `pick_per_order numeric(12,2) default 0`, `pick_per_extra_item numeric(12,2) default 0`, `return_per_unit numeric(12,2) default 0`, `monthly_minimum numeric(12,2) default 0`, `unique(customer_id, effective_from)`, all `>= 0`. The rate for a day = the row with the greatest `effective_from <= day`.
- `public.daily_stock_snapshots(snapshot_date date, customer_id, product_id, units int, pk(snapshot_date, product_id))`: units = end-of-Bangkok-day on_hand in storage + receiving + damaged (damaged goods still occupy space; document this), computed **from the ledger** (`sum(qty_change)` up to the end of that Bangkok day), so it can be backfilled for any date.
- `private.snapshot_day(p_date date)`: idempotent (`on conflict do update`). pg_cron daily at 00:10 Bangkok (17:10 UTC) snapshots yesterday and re-checks the previous 7 days.
- `public.invoices`: `id`, `invoice_no` (`INV-YYYYMM-####`, assigned at finalization), `customer_id`, `period_month date` (first day), `status text check in ('draft','finalized','void')`, `subtotal`, `vat_rate`, `vat_amount`, `total` (numeric(12,2)), `generated_at`, `generated_by`, `finalized_at`, `finalized_by`, `voided_at`, `voided_by`, `void_reason`, `unique(customer_id, period_month) where status <> 'void'`.
- `public.invoice_lines`: `id`, `invoice_id`, `line_type text check in ('storage','receive','pick_order','pick_extra_item','return','minimum_topup')`, `description_th`, `quantity numeric(14,2)`, `unit_price numeric(12,4)`, `amount numeric(12,2)`.
- Finalized invoices and their lines are **immutable** (trigger). Void is the only change allowed (admin aal2, reason required), and a new draft can then be generated.
- RLS: admin full read; staff none; customer select own **finalized** invoices and lines.

### C2. Computation `generate_invoice_draft(p_customer_id, p_month date, key)` (admin aal2)
Using Bangkok month boundaries and the rate effective **per day** (rates can change mid-month):
- storage = Σ over days of `units(day) × storage_per_unit_day(day)`
- receive = Σ units received (movement `receive`) × rate on that day
- pick_order = count of orders **shipped** in the month × rate; pick_extra_item = Σ over those orders of `max(0, total_units − 1)` × rate
- return = Σ units returned × rate
- minimum_topup = `max(0, monthly_minimum − subtotal_before_minimum)`
- Round each line amount to 2 decimals with `round(…, 2)` (half away from zero), then subtotal = Σ lines, VAT = `round(subtotal × vat_rate / 100, 2)`, total = subtotal + VAT.
- Re-generating a draft replaces the previous draft for that month. A finalized month → `INVOICE_FINALIZED`. A month that is not yet over → allowed as a preview but flagged `is_preview` in the response and **cannot be finalized** until the month has ended (`PERIOD_NOT_CLOSED`).
- `finalize_invoice(p_invoice_id, key)` assigns `invoice_no` (unique under concurrency). `void_invoice(p_invoice_id, p_reason, key)`.

### C3. UI
- `/admin/billing/rates`: per merchant, rate history, add a new effective-dated rate (Thai labels and an example calculation preview).
- `/admin/billing`: month picker → table of merchants with draft/finalized status and totals → generate drafts (one or all) → review lines → finalize / void.
- `/admin/billing/invoices/[id]/print`: A4 Thai invoice layout (ใบแจ้งค่าบริการ): seller block (from `app_settings.company_profile`, which the owner fills in), merchant block, period, lines, subtotal, VAT 7%, total, total in Thai words (implement and unit-test `bahtText()`), and a note that this is a service statement, **not** a tax invoice unless the owner is VAT-registered and adds the required fields (flag for the owner).
- Portal: `/portal/invoices` list + print view of their finalized invoices.

## D. Tests
- **DB:** count flow: blind column hidden from staff while open (both the view and a direct column select are denied); recount supersedes; `UNCOUNTED_LINES`; approval applies `counted − system_at_count` **with movements happening between count and approval** (fixture: count 10 when system 12 → pick 3 → approve → on_hand = 12 − 3 − 2 = 7); `COUNT_CONFLICT`; `COUNT_ALREADY_OPEN`; approval needs aal2; ledger consistent after approval.
  Reports on fixtures (aging buckets at the boundaries 30/31, 60/61, 90/91 days; expiring includes expired; productivity active hours).
  Billing: snapshot from ledger equals the actual end-of-day stock; a mid-month rate change splits storage correctly; the minimum top-up; VAT rounding; regenerate replaces the draft; `INVOICE_FINALIZED`; `PERIOD_NOT_CLOSED`; finalized immutable; void then regenerate; invoice_no unique; customer sees only own finalized invoices; staff sees none.
- **Concurrency:** parallel `submit_count_line` for the same line → one active line + superseded history; parallel `finalize_invoice` for different merchants → unique invoice numbers; `approve_stock_count` racing with `pick_item` → consistent ledger.
- **Unit:** `bahtText()` (0, 1, 11, 21, 101, 1,000,000, 1,234,567.89, satang rounding), money formatting.
- **E2E:** full count with one variance → admin approves → stock updated → variance report shows accuracy %; generate + finalize an invoice for SHOP-A for the previous month (fixtures backdated) → the merchant sees it in the portal; the aging and expiring reports render and export.

## Stop and ask the owner
- **Real billing rates and model** (show them the placeholder model in Thai, with an example invoice, and ask them to confirm or change it).
- Company profile for the invoice header, and whether they are VAT-registered.

## Phase-specific acceptance
- `docs/stock-count.md` and `docs/billing.md` explain the formulas in plain Thai with a worked example each.
