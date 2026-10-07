# Phase 2 report: stock ledger, receiving against invoices, FEFO goods issue, stock reports

## 1. ⚠️ Needs owner action / decisions

1. **Run the client-name scan yourself.** I was told never to read `docs/private/`, so I cannot check that the first client's real name is absent from tracked files. Run `git grep -i "<name>"` (it must print nothing). I only used fictional names (`BRAND-DEMO`, `INV-DEMO-…`, `DO-DEMO-…`).
2. **Owner decisions recorded here (change them if wrong):**
   - A deactivated customer blocks all of its portal users (Phase 1 review MAJOR-2).
   - Receiving tolerance is zero: any difference between the invoice and what was received needs a note (≥ 5 characters) before the receipt closes.
   - Expired lots cannot be issued, except by an admin with MFA (aal2) who gives a reason.
   - Choosing a lot that is not the FEFO suggestion is allowed for staff, with a reason that is saved on the movement.
3. **Interpretations I made on stock semantics** (no change to the prompt, please confirm):
   - **"Not FEFO" compares lots, not locations.** Taking the same lots in the same quantities from other locations (or choosing which serials of the right lot) is not an override. Taking a different lot is. See §4.
   - **A damaged serial stays `in_stock` but moves to the DAMAGED location** (so "in_stock serials per location = on_hand" always holds). The enum value `damaged` is not used.
   - **Reports use a receipt's date, not the time of entry.** In the client movement report the date of a row is the receipt date (receive/import), the delivery date (issue, once set), otherwise the day of the movement (Bangkok time).
4. **Supabase advisors (dev):** 13 WARNs `authenticated_security_definer_function_executable` — all intentional (the stock RPCs, `import_products`, `log_export`, `log_admin_action`). Each checks the caller first and has a test for every role. Plus the Phase 1 WARN "leaked password protection" (a Pro-plan setting). INFO: `idempotency_keys` and `private.document_counters` have RLS and no client policy (on purpose).
5. **Still open from before:** create the private GitHub repo (nothing has been pushed).

## 2. What was built

**Task 0 (Phase 1 review follow-ups, one commit each)**
- MAJOR-1: `public.log_admin_action()` (admin + aal2 only, refuses any detail key containing "password"); every user-management action calls it after success (`src/features/users/admin-audit.ts`). E2E checks the rows and their actor.
- MAJOR-2: `private.current_app_role()` and `current_customer_id()` return null for a customer user whose customer is inactive. Tests cover deactivated and reactivated (DB and E2E).
- MINOR-1 `USER_SESSION_UPDATE_FAILED` Thai warning; MINOR-2 `40P01`/`40001` map to `DEADLOCK_RETRY`; MINOR-4 `createGuardedClient()` (`src/lib/auth.ts`) is used by every staff/portal page query, so the E2E server log has **0** `permission denied` (42501) lines.
- Docs commit `docs: phase 1 review and phase 2 prompt` (nothing from `docs/private/`).

**Database** (`supabase/migrations/20261008090001…012`)
- Tables `stock_levels`, `stock_movements` (immutable), `inbound_receipts`, `inbound_receipt_expected`, `outbound_issues`, document counters `GR-YYYYMMDD-####` / `GI-…`; RLS on all, no client writes. `SERIAL_MODE_LOCKED` also fires when the product has stock.
- `private.apply_movement()` (atomic, never below zero), `to_base_qty()`, `resolve_lot()`, `lock_stock_levels()` (one global lock order: location, lot), serial helpers.
- RPCs, all idempotent and staff-only: `create_inbound_receipt`, `set_receipt_expected`, `receive_stock`, `get_receipt_reconciliation`, `close_inbound_receipt`, `create_outbound_issue`, `suggest_fefo`, `issue_stock`, `close_outbound_issue`, `adjust_stock`, `transfer_stock`, `import_stock`, `serial_lookup`; serial support in receive/transfer/adjust/issue.
- Views/reports (security invoker): `v_stock_on_hand`, `v_product_stock_summary`, `report_stock_card`, `report_movements`, `report_client_movements`, `report_client_stock`, `stock_on_hand_totals`.

**App**
- Scan screens: `src/components/scan-input.tsx` (wedge scanner + inline camera via `@zxing/browser`, focus rules, 1500 ms de-duplication, beep/buzz/vibrate in `src/lib/feedback.ts`), `/receiving`, `/receiving/[id]` (+ `/print`), `/issues`, `/issues/[id]` (+ `/print`), `/scan/move`, `/stock/adjust`, `/stock/import`.
- Lists and reports: `/stock` (filters, totals row, amber/red lots, export), product tabs "สต็อกตามตำแหน่ง" and "Stock Card", `/reports/movements` (keyset "โหลดเพิ่ม"), `/reports/client` (two tabs, presets, English headers with Thai underneath), `/serials` and `/labels/serials`.
- Excel: `src/lib/excel.ts` (`escapeCell`, title block, frozen header, capped widths), export routes under `src/app/api/` that check the caller, refuse > 50,000 rows (`EXPORT_TOO_LARGE`) and call `log_export` before sending anything.
- Demo seed: `scripts/lib/seed-demo.ts` (called by `npm run seed:dev`, safe to repeat): 3 closed receipts with invoices, one short line with a discrepancy note, 3 FEFO issues, a move, a damaged adjustment, a near-expiry lot, an expired lot, and 1 open receipt + 1 open issue to start a demo from.
- `npm run db:types` now reads the schema through `SUPABASE_DB_URL`, so no `supabase login` is needed.

## 3. Verification

| Check | Result |
|---|---|
| `npm run lint` | 0 errors, 0 warnings |
| `npm run typecheck` | 0 errors |
| `npm run test` | 18 files, 261 passed |
| `npm run test:db` | 14 files passed, 0 failed (a 5000-row stock import runs in under 6 s) |
| `npm run test:conc` | 6 / 6 passed, three runs in a row (3 × 6 = 18 passes) |
| `npm run build` | succeeds |
| `npm run check` | exit 0 |
| `npm run test:e2e` | 64 passed (32 per project, desktop and mobile), 0 failed; server log has 0 `permission denied` lines |
| Advisors | §1 item 4 |
| Secret scan | only placeholders, docs and fake test fixtures |
| Browser check | every new page screenshotted at 1280 px and Pixel 7 width in `docs/screenshots/phase-2/` |

DB test coverage: RLS matrix (anon, customers A/B, staff, admin aal1/aal2) for every new table and view; every RPC has the happy path, every error code it can raise, FORBIDDEN for a customer and an inactive staff user, a permission error for anon, an idempotent replay and `IDEMPOTENCY_CONFLICT`; `tests.assert_ledger_consistent()` and `tests.assert_serials_consistent()` run at the end of every stock test.

## 4. Deviations from the prompt and why

- **FEFO "differs" compares lots.** The prompt says a non-FEFO allocation needs a reason. Taken literally (location code in the sort order), taking the right lot from another shelf, or choosing which serial of the right lot to ship, would demand a reason for no business reason. A new migration (`…010`) compares quantity per lot. A different lot still needs the reason.
- **Fixes found by my own tests were new migrations** (`…009` expired-lot check skipped by a null comparison; serial issue touched all serials), not edits of applied ones (STANDARDS §5.1).
- **Damaged serials stay `in_stock`** (see §1).
- **Reconciliation status uses icons, not emoji** (DESIGN §8 forbids emoji). Status text: ตรงกัน / ขาด / เกิน / ไม่อยู่ในรายการ / BBD ไม่ตรง.
- **Success band fades after about 4 s, not 1.5 s,** so the "+72 EA · คงเหลือ …" text can be read.
- **`stock_on_hand_totals()` and migration `…012` were added** (not in the prompt): the stock list is paged, so the totals row needs a server aggregate; PostgREST returns at most 1000 rows per request, so exports page through results and the client report needed a fully deterministic order.
- **Report functions refuse customers (`FORBIDDEN`),** although the prompt says "security invoker so RLS applies": customers cannot read the ledger by RLS anyway, and the portal reads come in Phase 5.
- **Customer-facing lists keep BBD in the Thai (Buddhist) calendar** as in Phase 1 (`formatDate`); exports use ISO 8601 dates.
- **Camera library:** `@zxing/browser` (updated 2026) rather than the unmaintained `html5-qrcode` (2023).
- **E2E teardown** switches triggers off inside one transaction (`session_replication_role = replica`) to remove E2E stock, because the ledger is immutable by trigger. It only deletes rows of `E2E-` customers, products and warehouses. The concurrency harness does the same for `TEST-CONC-` fixtures.
- **Table readers shared:** the file reader moved from the product importer to `src/lib/table-file.ts` (no behaviour change).

## 5. Known limitations

- Transfers between warehouses work on the same screen as moves, but there is **no "in transit" status or confirm-receipt step** (FR-36, deferred).
- The client movement report scans the customer's movements and filters by document date; at ~1M movements a year it may need a date index on documents (not needed at demo size).
- A deactivated product cannot be issued from (it fails `PRODUCT_INACTIVE`, as specified); reactivate it first.
- The unexpected-product check on a receipt is by product, so a different lot of an expected product shows as "ไม่อยู่ในรายการ" in the reconciliation table but no orange warning on the scan screen.
- Reserved stock is always 0 until orders arrive (Phase 4).
- Dev-only Next.js notes ("validate instant UI … NEXT_REDIRECT") still appear for redirecting pages; harmless.

## 6. Deferred items

- Cross-warehouse transfer **status** (in transit + confirm), see above. (The transfer itself works.)
- Nothing else from the prompt's deferral list: the `/serials` lookup page and generated-serial label printing were built.

## 7. Proposed additions (not built)

- Low-stock / expiry alert list (FR-39, FR-114) on the dashboard (Phase 3).
- A scheduled weekly/monthly emailed client report (FR-104).
- A "print all labels of this receipt" button for manufacturer serials.
- Barcode scanning of pack barcodes on the expected-list upload.
- CI running `npm run check`, `test:conc` and E2E.

## 8. สรุปภาษาไทย

- เฟส 2 เสร็จแล้ว: รับสินค้าเข้าตาม Invoice ของเจ้าของสินค้า (สแกน เทียบรายการ ขาด/เกิน/ผิด BBD แล้วปิดใบรับ), เบิกออกแบบ FEFO (หมดอายุก่อน เบิกก่อน), ย้ายตำแหน่ง, ปรับยอด และนำเข้ายอดตั้งต้นจากไฟล์
- ยอดสต็อกเปลี่ยนได้ทางฟังก์ชันในฐานข้อมูลเท่านั้น ติดลบไม่ได้ แก้ประวัติย้อนหลังไม่ได้ และกันกดซ้ำ ทดสอบยิงพร้อมกัน 6 แบบ ผ่านทุกรอบ
- รายงานรูปแบบที่ลูกค้ารายแรกใช้ (Stock Movement + Stock Amount) มีฟิลด์ครบ ส่งออก Excel ได้ มีปุ่มช่วงเวลา สัปดาห์นี้/ที่แล้ว เดือนนี้/ที่แล้ว และ 24 ชม. ล่าสุด
- พิมพ์ใบรับสินค้าและใบส่งสินค้า (A4 ขาวดำ) ได้ พิมพ์ฉลาก Serial และค้นหา Serial ได้
- แก้ 2 เรื่องจากรีวิวเฟส 1 แล้ว: ประวัติการแก้ไขผู้ใช้บอกว่าแอดมินคนไหนทำ และปิดใช้งานร้านค้าแล้วพนักงานของร้านนั้นเข้าไม่ได้
- ข้อมูลตัวอย่าง (BRAND-DEMO) ใส่ให้แล้ว มีใบรับ 3 ใบ ใบเบิก 3 ใบ ล็อตใกล้หมดอายุและหมดอายุแล้ว กับใบรับและใบเบิกที่ยังเปิดอยู่ไว้เริ่ม demo
- สิ่งที่คุณต้องทำ: (1) รัน `git grep -i "<ชื่อลูกค้ารายแรก>"` เองว่าไม่พบ (ผมห้ามเปิดไฟล์ลับ) (2) ยืนยันข้อตีความ 3 ข้อในหัวข้อ 1 (3) สร้าง GitHub repo แบบ private

### สคริปต์ demo 5 นาที (รับ → เบิก → รายงาน)

เตรียม: `npm run seed:dev` แล้ว `npm run dev` เปิด http://localhost:3000 ล็อกอินเป็นพนักงาน (รหัสผ่านอยู่ในไฟล์ `.env.test.local`)

1. **รับสินค้า (2 นาที)** เมนู "รับสินค้า" → เปิดใบ `INV-DEMO-0004` (ยังเปิดอยู่ มีรายการตาม Invoice 2 บรรทัดแล้ว)
   - สแกน/พิมพ์รหัสสินค้า `90040002` แล้ว Enter → เปลี่ยนหน่วยเป็น CS ใส่ 4 → ล็อตกับ BBD เติมให้ → "บันทึกรับเข้า" แถบเขียวบอก +96 EA และยอดคงเหลือ
   - สแกน `90010003` รับ 8 CS (ตั้งใจให้ขาด 2 ลัง) → ตารางเทียบแสดง "ตรงกัน" บรรทัดแรก และ "ขาด" บรรทัดที่สอง
   - กด "ปิดใบรับ" ระบบบังคับให้ใส่หมายเหตุอธิบายความต่าง แล้วกด "พิมพ์ใบรับสินค้า"
2. **เบิกออก FEFO (2 นาที)** เมนู "เบิก/ส่งออก" → เปิดใบเบิกที่ยังเปิดอยู่
   - สแกน `90020002` ใส่ 1 CS → ระบบแนะนำล็อต BBD ใกล้สุดก่อน (แถบเหลือง = ใกล้หมดอายุ ≤ 30 วัน) → "ยืนยันตามที่แนะนำ"
   - กด "เลือกล็อตเอง" ลองเลือกล็อตอื่น → ระบบบังคับใส่เหตุผล ล็อตที่หมดอายุขีดฆ่าและเลือกไม่ได้
   - "ปิดใบเบิก" ใส่เลขเอกสารการส่งกับวันที่ส่ง แล้วพิมพ์ใบส่งสินค้า
3. **รายงาน (1 นาที)** เมนู "รายงาน" → เลือก BRAND-DEMO → กด "สัปดาห์นี้" หรือ "24 ชม. ล่าสุด" จะเห็นแถวรับและแถวส่งพร้อมฟิลด์ครบ (Material Code, BBD, Qty in EA, Activity, Date of receive, Invoice, Date of delivery, Delivery document) → "ส่งออก Excel" → แท็บ "Stock Amount Report" ดูยอดเป็นลัง เช่น "12 CS + 5 EA" → ปิดท้ายที่หน้าสินค้า → แท็บ Stock Card

### ขั้นตอนทดสอบกล้องมือถือ
ดูหัวข้อ "Testing the camera scanner from a phone" ใน `README.md` (ต้องเปิดผ่าน HTTPS หรือใช้ tunnel)
