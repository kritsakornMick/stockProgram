# Phase 5: Stock counts, service billing and invoices, audit viewer

## Role and ground rules
You are a senior full-stack engineer continuing a warehouse fulfillment system. The owner is a Thai beginner. Explain in simple Thai, write code and docs in English, and write the UI in Thai.

Before you start, read these files: `CLAUDE.md`, `PLAN.md`, `docs/STANDARDS.md`, `docs/DESIGN.md` (v2 + Pinnacle theme), `docs/REQUIREMENTS.md`, and every `docs/phase-*-report.md` and `docs/phase-*-review.md`.

Rules:
- Never read `docs/private/`.
- Never write the client's name anywhere.
- Never push to `main`.

## Why, and deadline
This phase completes the boss's 8 categories for the **20 Oct 2026** demo:
- category 3: cycle count with approval;
- category 7: billing from real activity, with invoices;
- category 8: count, adjustment and billing reports, plus the audit trail viewer.

**Time box: 15 Oct 2026.**

If you run short of time, defer in this order:
1. serial counting by scan;
2. staff productivity report;
3. aging report chart.

**Never defer:** count variance math, billing math, RLS, tests.

## Base design
Use **`prompts/drafts/phase-6-counts-reports-billing.md`** as the detailed spec for:
- **A** (stock counts, including the exact variance rule in A2);
- **B** (reports: aging, expiring, audit viewer; staff productivity is deferrable);
- **C** (billing);
- **D** (tests).

The changes below win over the draft.

## Changes to the draft
1. **Billing model: activity-based rate card per customer.** This fits the first client's tender and the boss's category 7.
   - Replace `billing_rates` columns with a flexible **rate card**: `rate_cards(id, customer_id, effective_from)` and `rate_card_lines(rate_card_id, activity text, unit_price numeric(12,4))`.
   - Allowed `activity` values:
     - `receive_unit` (per EA received, from `receive`/`import` movements);
     - `issue_unit` (per EA issued on goods issues);
     - `order_pick_pack` (per shipped order);
     - `order_extra_item` (per EA beyond the first in a shipped order);
     - `return_unit` (per EA returned);
     - `storage_unit_day` (per EA per day, end-of-day stock from the ledger, damaged included);
     - `monthly_minimum`.
   - The rate for a day is the card with the greatest `effective_from <= day`.
   - **Manual charges:** `invoice_adjustments(invoice_id, description_th, quantity, unit_price, reason, created_by)` lets an admin add lines that are not yet automated, for example labels or EMS. These are allowed only while the invoice is a draft.
   - **Seed placeholder rates for every customer** (clearly marked "ตัวอย่าง"). The owner has not given real rates yet. Admins edit them in the UI.
2. **No pg_cron and no snapshot table.**
   - Compute end-of-day stock per product **from the ledger on demand** inside `generate_invoice_draft`: sum `qty_change` up to the end of each Bangkok day, using a window over days.
   - This keeps the system portable to plain PostgreSQL (see `docs/portability.md`).
   - Add the indexes it needs and a DB test with about 90 days × 20 products that finishes under 3 s server time.
3. **Invoice wording.**
   - Title: **"ใบแจ้งค่าบริการ"**.
   - Show the note "เอกสารนี้ไม่ใช่ใบกำกับภาษี".
   - VAT 7% comes from `app_settings.vat_rate`.
   - The seller block comes from `app_settings.company_profile`. Seed it with placeholders; admin edits it on `/admin/settings`.
   - `bahtText()` must be unit-tested.
4. **Navigation stays at 6 items.**
   - Counts live under **"สต็อกคงเหลือ"** as a tab "นับสต็อก".
   - Billing and invoices go under **"เพิ่มเติม"**, admin only: "ค่าบริการ".
   - The audit viewer goes under **"เพิ่มเติม"**, admin only: "ประวัติการแก้ไข".
   - Reports appear in the **"รายงานอื่นๆ"** list.
5. **Portal:** add a tab **"ค่าบริการ"** with the customer's own **finalized** invoices, a print view, and the line drill-down.
6. **Dashboard:** add count approvals waiting and draft invoices for last month to the **"ต้องดำเนินการ"** list.
7. **UI:** use the shared components and the Pinnacle theme tokens only. Do not hard-code colours.

## Where you run (read carefully)
- **In a cloud session:**
  - Direct Postgres is unreachable. **Do not apply migrations and do not run DB/conc/E2E tests.**
  - Write migrations, RPCs, DB tests, concurrency tests, E2E specs and UI.
  - Verify with lint, typecheck, unit tests and build.
  - In the report, list every migration and test file as **"written, not yet applied/run"**. The reviewer applies and runs them locally.
- **Locally:** run the full Definition of Done.

## Definition of Done (local)
- `npm run check` passes.
- `npm run test:conc` passes 3×.
- `npm run test:e2e` passes 2×.
- `npm run test:e2e:prod` passes.
- Advisors show no new security errors.

Deliverables:
- Screenshots in `docs/screenshots/phase-5/`:
  - count scan (blind);
  - count review with variance;
  - rate card;
  - invoice draft;
  - invoice print;
  - portal invoices;
  - audit viewer.
- `docs/stock-count.md` and `docs/billing.md`: plain-Thai explanations with worked examples.
- `docs/REQUIREMENTS.md` statuses updated.
- `docs/DEMO.md`: a 2-minute segment "count with one variance → approve → invoice for last month → customer sees it". Keep the whole demo within 15 minutes.
- `docs/phase-5-report.md`: deviations, deferred items, Thai owner notes.
- Questions for the owner:
  - real rates;
  - company profile;
  - VAT registration.
