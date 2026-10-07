# Phase 2 review

Reviewer: Opus · Date: 2026-10-08 · Scope: commits `2a9df93..3ce442d` against `prompts/phase-2-stock.md`, `docs/STANDARDS.md` and `docs/REQUIREMENTS.md`.

**Verdict: PASS. No BLOCKER or MAJOR findings.** The minor items below, including a flaky-scan bug found by the reviewer's E2E run (MINOR-5), are folded into Task 0 of the Phase 3 prompt.

## BLOCKER / MAJOR

None. The ledger core is correct:
- `apply_movement` uses a single conditional UPDATE (`on_hand + change >= 0`).
- Every multi-row path locks rows in one global order, `(location_id, lot_id)`.
- `issue_stock` locks the product's rows in the warehouse before it computes FEFO, so the suggestion and the allocation cannot race.
- Expired lots are blocked for everyone except an admin with aal2 and a reason.
- The Phase 1 MAJOR fixes are in place.

## MINOR

### MINOR-1 · Inactive product or location traps its stock
`private.apply_movement` raises `PRODUCT_INACTIVE` / `LOCATION_INACTIVE` for every movement, including outbound ones.
**Failure scenario:** staff deactivate a product (or a shelf) that still holds stock. That stock can then no longer be issued, adjusted out, or moved away.
**Fix:**
- Allow **decreasing** movements (`qty_change < 0`) on an inactive product or location. That covers issue, adjust down, `transfer_out` and the damaged move-out.
- Keep blocking increases.
- DB tests: issue and transfer out of an inactive location succeed; a receive into it still fails.

### MINOR-2 · BBD shown in Buddhist-era years
**Owner decision (reviewer):** BBD must match what is printed on the packaging, and the client reads English report fields.
**Fix:**
- Show **BBD** everywhere (screens, prints, labels, exports) as `DD/MM/YYYY` in the **Christian era**.
- Show **all dates** on `/reports/client`, the portal reports and their exports in the Christian era as well.
- Other staff screens may keep Thai Buddhist-era dates.
- Put this in one shared formatter, with unit tests.

### MINOR-3 · The E2E teardown can delete non-E2E history
`tests/e2e/global-teardown.ts` deletes `stock_movements` / `stock_levels` by `location_id in (E2E- warehouses)`, whatever the product. If a test ever moves a seed product into an E2E warehouse, that product's real history is deleted.
**Fix:** before deleting, check that no non-E2E product has rows in E2E warehouses. If one does, raise an error instead of deleting. Apply the same rule in the concurrency harness.

### MINOR-5 · A legitimate re-scan right after saving is silently dropped (found by the reviewer's E2E run)
`createScanDeduper` ignores the same code for 1500 ms even when the previous scan already finished (was saved). **Failure scenario:** a staff member receives SKU X lot A, saves, and scans X again within 1.5 s to receive lot B. Nothing happens, with no sound and no message. The reviewer's run failed this way: `tests/e2e/stock.spec.ts:97` (mobile) timed out waiting for `#receive-lot` after the second `scan(page, fx.p2.qr)`. Sonnet's own run passed only because of timing, so the test is flaky.
**Fix:**
- Reset the deduper after any completed action (save, cancel, error shown), so dedupe protects only against a scanner double-read *while the same scan is still active*.
- Unit-test the reset.
- Make the E2E deterministic: no reliance on wall-clock gaps. Run the stock spec 5 times in a row (`--repeat-each=5`) and report the result.

### MINOR-4 · Client report scalability (track only)
`report_client_movements` scans every movement of a customer and then filters by document date. That is fine for the demo, but too slow at around 1 M movements a year.
**Fix:** add it to the Phase 7 performance checklist in `PLAN.md`, together with indexes on the document date columns. No code change now.

## Deviations
Every item in `docs/phase-2-report.md` §4 was checked. All are **accepted**:
- **FEFO judged per lot:** sensible, and confirmed as an owner decision.
- **Damaged serials:** stay `in_stock` in the DAMAGED location. The invariant holds and `issue_stock` refuses damaged locations.
- **Report dates:** follow the document dates.
- **New fix migrations** instead of editing applied ones: correct.
- **Paged exports with a 50 k cap:** good.
- **`@zxing/browser` for scanning:** good.
- **Disabling triggers for test cleanup:** acceptable, because it is dev-guarded (`assertDevEnvironment` in `run-concurrency-tests.ts` and in the teardown) and limited by name. See MINOR-3.

## Deferred
FR-36 cross-warehouse "in transit" status is accepted as deferred. It is not needed for the demo.

## Command results (run by the reviewer)

| Command | Result |
|---|---|
| `npm run check` | pass (lint, typecheck, unit, DB, build) |
| `npm run test:conc` | pass, 3 runs in a row |
| `npm run test:e2e` | **1 failed** (mobile, stock.spec.ts:97, see MINOR-5), 6 did not run after it, 57 passed. Not a regression in stock logic. |
| Client-name scan (`git grep`, real name) | 0 hits in text files. The only matches are random bytes inside PNG screenshots and npm integrity hashes. |

## Code read by the reviewer
- `20261008090003_stock_core.sql`: `to_base_qty`, `lock_stock_levels`, `apply_movement`, `resolve_lot`.
- `20261008090010_fefo_compares_lots.sql`: the final `issue_stock`.
- The test cleanup paths: `tests/e2e/global-teardown.ts` and `tests/concurrency/support.ts`.

## สรุปภาษาไทยสำหรับเจ้าของโปรเจกต์

**เฟส 2 ผ่าน ไม่มีปัญหาร้ายแรง** ผมรันตรวจซ้ำเองแล้ว รวมถึงทดสอบให้หลายคนตัดสต็อกพร้อมกัน 3 รอบติด ยอดไม่เพี้ยนและไม่ติดลบ

**ข้อตีความ 3 ข้อที่ Sonnet ถาม ผมยืนยันให้แล้ว**
1. **"ไม่ตาม FEFO" ดูที่ล็อต:** ต้องใส่เหตุผลเมื่อเลือกล็อตอื่น แต่หยิบล็อตเดียวกันจากชั้นอื่นไม่ต้องใส่
2. **Serial ของเสีย:** ย้ายไปอยู่ตำแหน่งของเสีย ยังนับว่าอยู่ในคลัง แต่เบิกออกไม่ได้
3. **วันที่ในรายงานลูกค้า:** ใช้วันที่ตามเอกสาร (วันรับและวันส่ง) ไม่ใช่วันที่คีย์

**ที่ให้แก้เพิ่ม (เรื่องเล็ก)**
- **ปิดใช้งานสินค้าหรือชั้นวางที่ยังมีของ:** ตอนนี้ของจะติดอยู่ เบิกออกไม่ได้ จะแก้ให้ยังเบิกหรือย้ายออกได้
- **สแกนสินค้าเดิมซ้ำทันทีหลังกดบันทึก ระบบเงียบไม่รับ:** เช่น รับสินค้าตัวเดียวกันแต่คนละล็อตติดกัน จะแก้ให้รับได้ปกติ
- **BBD:** แสดงเป็นปี ค.ศ. ทุกที่ (เช่น 15/03/2027) ให้ตรงกับที่พิมพ์บนซองสินค้า รายงานของลูกค้าก็ใช้ ค.ศ. ทั้งหมด
