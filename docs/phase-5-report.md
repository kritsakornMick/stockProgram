# Phase 5 report: stock counts, aging and expiring reports, activity billing, invoices, audit viewer

## 1. Needs owner action / decisions

1. **Give me the real service rates.** Every customer starts with a **sample rate card** (`rate_cards.is_sample = true`, seven placeholder rates). Invoices made from it are correct arithmetic on made-up prices. The invoice page and the portal show a visible "ตัวอย่าง" mark until a real card is saved. Send the real prices per customer (or one price list), and the effective date.
2. **Give me the company profile for the invoice header** (company name, address, tax ID, phone, bank account). Until you fill it in on `/admin/settings`, the header carries `sample: true` and the print view says so.
3. **Decide the VAT.** Is the company VAT-registered? If yes, the rate (usually 7%) goes into `/admin/settings` and invoices show the VAT line. If no, leave it at 0. The document is a **"ใบแจ้งค่าบริการ" (service statement), not a tax invoice (ใบกำกับภาษี)**. A real tax invoice needs a tax accountant's wording, sequence rules and a seller block that is legally correct. It is not built (section 6).
4. **Rehearse the new demo segment once** (`docs/DEMO.md`, the count and invoice part, 2 minutes) after `npm run demo:prepare`. The automated browser tests run every step, but nobody has done it by hand on a phone.
5. **Decisions I made that you may want to change:** a count is **blind** by default (the counter never sees the system quantity); only an **admin with the second step** approves a count; a **submitted** count blocks a new count on the same shelves or products (section 4); a finalized invoice cannot be edited, only voided.
6. **Prove the Phase 5 migrations on an empty database before Phase 7.** Migration `20261012090004_billing_core` needed a manual recovery on dev (section 4). Nothing in this phase touched production. Before Phase 7, apply all Phase 5 migrations to a fresh database once and confirm they run clean from zero (the DB tests already do this inside a rolled-back transaction, but a real empty project is the proof).
7. **The dev database is small and stalls under parallel load.** Running the browser tests with 3 workers hit "statement timeout" errors on queries that take 3 ms alone; I reduced the suite to **1 worker** (section 4). If you want faster and calmer test runs, either upgrade the Supabase dev compute (costs money, your decision) or point the tests at a local database. I did neither.
8. **Still open from before:** create the private GitHub repository (nothing has been pushed), `auth_leaked_password_protection` is still off (a dashboard setting on the Pro plan), install the PostgreSQL client tools for `db:backup`.

## 2. What was built

**Database** (`supabase/migrations/20261012090001` to `20261012090008`)
- `stock_counts`: `stock_counts`, `stock_count_locations`, `stock_count_lines` with RLS, guard triggers and audit; RPCs `create_stock_count`, `submit_count_line` (a recount replaces the figure and keeps the history), `submit_stock_count` (uncounted lines must be confirmed as zero), `approve_stock_count` (admin with the second step; writes the differences as ordinary stock movements through `apply_movement`, rows locked in a fixed order, `COUNT_CONFLICT` when stock changed so far that the approval would go negative), `cancel_stock_count`, `count_progress`, `count_uncounted`, `count_lines_review`, `report_count_variance`, `report_count_accuracy`.
- `count_view_privileges`, `count_conflict_detail`: blind counting (section 4) and a complete JSON list in `COUNT_CONFLICT`.
- `reports_aging_expiring`: `report_aging`, `report_aging_summary`, `report_expiring`, `audit_log_tables`; the loss report now includes approved count differences.
- `billing_core` and `billing_rpcs`: `rate_cards`, `rate_card_lines` (with `is_sample`), `invoices`, `invoice_lines`, `invoice_adjustments`; VAT and company profile in `app_settings`; `save_rate_card`, `generate_invoice_draft` (computed from the ledger and the shipped orders, in SQL, Asia/Bangkok month), `add_invoice_adjustment`, `remove_invoice_adjustment`, `finalize_invoice` (invoice number, snapshot, immutable afterwards), `void_invoice`, `dashboard_billing_actions`. Admin-only tables; a customer reads only its own finalized invoices.
- `realtime_counts_invoices`: the dashboard follows counts and invoices live (row-level security filters the events).
- `audit_log_tables_loose_scan`: see section 3 (performance).

**App**
- Counts: `/counts` (hub), `/counts/new`, `/counts/[id]` (progress, review table with variance, submit, approve / cancel), `/counts/[id]/scan` (blind scan screen, mobile first), print sheet and Excel export (`src/features/counts`, `src/app/(staff)/counts`, `src/app/(print)/counts`, `src/app/api/reports/count-variance`).
- Reports: `/reports/aging`, `/reports/expiring`, `/reports/count-variance`, count accuracy, all with logged Excel exports (`src/app/api/reports/*`).
- Audit viewer: `/admin/audit` (filters, JSON diff, keyset paging, exports listed with the report name) (`src/features/audit`).
- Billing: `/admin/billing` (month table, generate one or all), `/admin/billing/rates`, `/admin/billing/invoices/[id]` (lines with day drill-down, manual charges, finalize, void), A4 print view, VAT and company profile on `/admin/settings`, `bahtText` and billing helpers (`src/features/billing`, `src/lib`).
- Portal: new tab "ค่าบริการ" with the customer's finalized invoices and a print view (`src/app/(portal)/portal/invoices`).
- Dashboard: counts waiting for approval and last month's draft invoices in "ต้องดำเนินการ".
- Demo: `npm run demo:prepare` adds last month's activity, old stock and a fresh blind count; `scripts/phase5-screenshots.ts`; `docs/screenshots/phase-5/` (desktop and Pixel 7); `docs/stock-count.md`, `docs/billing.md`, `docs/DEMO.md` segment.
- Tests: `supabase/tests/460`, `470`, `480`, `485`, `490` (counts, reports, billing maths and rounding, security, a 90 days x 20 products timing test), concurrency tests for counts and billing, unit tests, E2E `counts.spec.ts`, `billing` and report specs.

**Fixes made while finishing the phase** (section 3)
- `src/components/scan-layout.tsx`: the scan frame clips with `overflow-clip` instead of `overflow-hidden`.
- `supabase/migrations/20261012090008_audit_log_tables_loose_scan.sql`.
- Test fixes in `tests/e2e/counts.spec.ts`, `tests/e2e/barcodes.spec.ts`; `playwright.config.ts` runs 1 worker.

## 3. Verification

| Check | Result |
|---|---|
| `npm run lint` | pass, 0 errors, 0 warnings |
| `npm run typecheck` | pass, 0 errors |
| `npm run test` (unit) | pass, 35 files, 579 tests |
| `npm run test:db` | pass, 39 of 39 files (after the loose-scan migration; the 490 timing test prints 20 ms for the draft, and once failed at 3274 ms during a database stall, then passed twice) |
| `npm run test:conc` | pass, 3 runs in a row of 21/21 (counts and billing under parallel callers), re-run after the fixes |
| `npm run build` | pass |
| `npm run test:e2e`, run 1 | pass, 152 passed, 1 skipped, 0 failed (1 worker, 17.8 min) |
| `npm run test:e2e`, run 2 (back to back) | pass, 152 passed, 1 skipped, 0 failed (1 worker, 17.0 min) |
| `npm run test:e2e:prod` | pass, build then the 9 realtime tests against `next start`, 9 passed (1.4 min) |
| Advisors (dev), security | no ERROR. WARN: the Phase 5 `SECURITY DEFINER` functions that signed-in users may call (`add_invoice_adjustment`, `approve_stock_count`, `cancel_stock_count`, `count_lines_review`, `count_progress`, `count_uncounted`, `create_stock_count`, `finalize_invoice`, `generate_invoice_draft`, `remove_invoice_adjustment`, `report_count_accuracy`, `report_count_variance`, `save_rate_card`, `submit_count_line`, `submit_stock_count`, `void_invoice`; each checks the caller's role inside and has a test that the wrong role gets `FORBIDDEN`), plus the old `auth_leaked_password_protection`. INFO: `rate_limits`, `idempotency_keys`, `private.document_counters` have RLS and no policy on purpose |
| Advisors (dev), performance | no ERROR. WARN `multiple_permissive_policies` on `invoices` and `invoice_lines` (select by admin and select by customer; deferred, section 5). INFO: 20 "unused index" (foreign-key indexes on tables with little data) |
| Secret scan (DoD item 7) | only placeholders: `.env.example`, the command text in docs, fake `pw` / `u:p` values in unit tests, and words (`service_role`) in docs, comments and DB tests. No key, token or real connection string |
| Screenshots | `docs/screenshots/phase-5/`: count scan (blind), count review with variance, rate card, invoice draft, invoice print, portal invoices, audit viewer, aging and expiring reports, dashboard list, settings |
| `demo:prepare` | ran after the last commit; fresh blind count SC-20261013-0073, a pending order to pick and last month's data for the invoice demo |
| `git status` / port 3000 | `git status` clean after the report commit; no server left running, port 3000 has no listener |

### Root causes found in the first full E2E run (3 failures on the mobile project)

The first full run (3 workers) had 128 passed, 3 failed, 1 skipped, 21 not run. Two causes were real and one was the shared test database:

1. **`counts.spec.ts:70` (and the same bug on every scan screen):** `ScanLayout` used `overflow-hidden`. That makes the frame a scroll container, so its sticky action bar ("ไปหน้าสรุปและส่งตรวจนับ" / save) stuck inside the frame and covered the last row, which on a phone was the "นับใหม่" button. Clicks on it were intercepted. Fixed with `overflow-clip` (commit `30f115f`). The test also asserted on the result band, which fades after 4 s, so under load the band was gone: the test now checks the exact band text at once.
2. **`orders.spec.ts:161`, `sales.spec.ts:148`, `products` low stock, audit tables, portal page:** all were `57014 statement timeout` (the `authenticated` role has an 8 s limit). I measured every Phase 5 page query as the real role (cold, then warm): `dashboard_billing_actions` 1.7 ms, `low_stock_products` 3 ms, portal functions 2 to 9 ms, dashboard functions 1 to 20 ms warm and at most 380 ms cold. They are not slow. The same trivial calls took 5 to 8 s only while the dev database stalled: `pg_stat_activity` showed a plain `BEGIN` active for 5 s with no wait event, `receive_stock` (min 2.8 ms) peaked at 6.5 s, and a CPU-only probe query (0.9 s normally) once took 3.4 s. It is a small shared instance (60 connections, about 1 s for a 3-million-row `count(*)`), and parallel browser workers push it into stalls. With 3 workers each run lost a test, with 2 about every second run, with 1 worker the suite is green and only about 2 minutes slower. The `sales.spec.ts:148` test also depends on the test before it in the same file, so it cannot be run alone by line number; the whole file passes.
3. **One real slow query:** `audit_log_tables()` used `select distinct` over the whole audit log (13 000 rows, 1 s cold, and it grows forever). Rewritten as a loose index scan on `audit_log_table_record_idx` (migration `20261012090008`): 1065 ms to 36 ms cold, 7 ms to 1.5 ms warm (commit `7502405`).
4. **`barcodes.spec.ts:41` (mobile), found while repeating the runs:** the receiving screen moves the focus to the quantity field 50 ms after it selects a product, and the test scanned inside that window, so the Enter landed in the quantity field. Test race, about 1 failure in 8 runs, now 16 of 16 after waiting for the focus.

## 4. Deviations from the prompt and why

- **Blind counting is enforced by the database, not by the app.** The counter's role has a column-level `select` grant on `stock_count_lines` that leaves out the system quantity and the difference; the full row is reachable only through a security-invoker view for staff review and through `count_lines_review()` (checks the role and that the count is no longer being counted). The scan screen never receives the system quantity, not even hidden. This is stricter than "hide it in the UI" and is covered by `460_stock_counts.test.sql`.
- **A new count is refused while another count that overlaps it is open or submitted** (the same shelf and the same product, or either side counts every product). A submitted count still waits for its approval, and a second count approved in between would apply differences measured against stock the first approval had already changed. The error is `COUNT_ALREADY_OPEN` and it names the blocking count; creation is serialised per warehouse with an advisory lock so two creations cannot both pass the check.
- **Serial-tracked products cannot be counted in this phase.** The scan screen refuses them with a Thai message and a whole-warehouse count leaves them out (deferred, section 5).
- **Sample rate cards with `is_sample`.** The prompt asked for "rates"; real ones are not known, so every customer gets a flagged placeholder card (`private.create_sample_rate_card`), and the UI marks anything built from it.
- **Invoice snapshot and `INVOICE_STALE`.** A draft stores the company profile, the VAT rate and the computed lines. `finalize_invoice` refuses (`INVOICE_STALE`) when the draft was computed before the month ended or with an older profile / VAT rate, so a finalized invoice always matches the data at the moment it was issued. Regenerate the draft, then finalize.
- **Manual recovery of migration `20261012090004` (billing core) on the dev database.** During Phase 5 this migration had to be brought to its intended state on dev by hand and recorded as applied; it was not applied cleanly by `db:push` in one go. I did not witness that recovery and I do not have a log of the exact statements, so I cannot list them here. What I can say: the file in the repository is the source of truth, the DB tests (480, 485, 490) pass against the dev schema and run the billing objects through every RPC, and `db:push` reports the history as up to date. A fresh database has never received the migration through `db:push` (section 1, item 6).
- **The E2E suite runs with 1 worker** (was 3), see section 3, cause 2. This changes the speed of the suite, not what it checks. No timeout was raised and no test was skipped.
- **Test changes:** `counts.spec.ts` (exact band text instead of a negative check on a fading band), `barcodes.spec.ts` (wait for focus). Both were wrong tests, not wrong behaviour.

## 5. Known limitations and deferred items

- **Serial counting** (counting serial-tracked products by serial number).
- **Staff productivity report** (lines counted, picks and receipts per person).
- **CSS aging bars** (the aging report shows the four buckets as numbers; the small bar graphic was cut).
- **`multiple_permissive_policies` WARN on `invoices` and `invoice_lines`.** Two permissive select policies (admin, customer) are evaluated for every query. Merging them into one policy with an `or` is a small migration, but it touches the isolation proof of a money table, so I did not rush it into the last step of the phase.
- **Tax invoices (ใบกำกับภาษี)** and credit notes: the document is a service statement. Needs the real company profile, VAT status and an accountant's rules first.
- Invoices are in Thai baht only and are produced one month at a time.
- The unit tests, DB tests and the E2E tests all run against the same shared dev database, so a full verification takes about 40 minutes.

## 6. Proposed additions (not built)

- Merge the two select policies on `invoices` and `invoice_lines`.
- A scheduled job that drafts last month's invoices on the 1st (today an admin presses "generate all").
- Credit notes, and a payment record (paid / unpaid) on an invoice.
- Scan-screen focus handling: a short queue for scans that arrive while the screen is still moving the focus.

## 7. สรุปภาษาไทย

- นับสต็อกใช้ได้แล้ว: เปิดใบนับ นับแบบปิดยอด (คนนับไม่เห็นยอดในระบบ) นับใหม่ได้ แล้วส่งให้แอดมินอนุมัติ ระบบปรับสต็อกให้เองและเก็บประวัติไว้
- มีรายงานสินค้าค้างนาน รายงานสินค้าใกล้หมดอายุ รายงานความแม่นยำการนับ และหน้าดูประวัติการแก้ไขข้อมูลของแอดมิน
- ระบบคิดค่าบริการรายเดือนจากงานที่ทำจริง (รับ เก็บ เบิก แพ็ก รับคืน) แอดมินตรวจฉบับร่าง เพิ่มค่าใช้จ่ายพิเศษได้ แล้วออกใบแจ้งค่าบริการ ร้านค้าเห็นใบที่ออกแล้วในหน้า "ค่าบริการ"
- **อัตราค่าบริการตอนนี้เป็นตัวอย่าง** และเอกสารเป็น "ใบแจ้งค่าบริการ" ไม่ใช่ใบกำกับภาษี
- ที่ต้องให้คุณตัดสินใจ: (1) ส่งอัตราค่าบริการจริงของแต่ละร้าน (2) ข้อมูลบริษัทสำหรับหัวใบแจ้ง (3) บริษัทจดภาษีมูลค่าเพิ่มหรือไม่ และอัตราเท่าไร
- ที่ยังไม่ได้ทำ: นับสินค้าที่ติดตาม Serial, รายงานผลงานพนักงาน, แท่งกราฟอายุสินค้า, ใบกำกับภาษี
- ระหว่างทดสอบพบ 2 จุดที่แก้แล้ว: ปุ่ม "นับใหม่" บนมือถือถูกแถบด้านล่างบัง และหน้ารายการตารางใน audit ช้าลงเมื่อข้อมูลเยอะ
- ฐานข้อมูลทดสอบ (dev) เล็กและค้างเป็นช่วงๆ เมื่อรันเทสต์หลายตัวพร้อมกัน จึงลดเหลือรันทีละตัว ถ้าต้องการให้เร็วขึ้นต้องอัปเกรดแพ็กเกจ Supabase (มีค่าใช้จ่าย คุณเป็นคนตัดสินใจ)
- ลองดู: รัน `npm run demo:prepare` แล้วทำตาม `docs/DEMO.md` ช่วงนับสต็อกและใบแจ้งค่าบริการ (ใช้เวลาประมาณ 2 นาที)
