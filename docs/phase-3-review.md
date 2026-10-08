# Phase 3 review

Reviewer: Opus · Date: 2026-10-08 · Scope: the Phase 3 commits up to `d4de85f` (hashes changed after the history rewrite; see the end) against `prompts/phase-3-realtime.md`.

**Verdict: PASS. No BLOCKER or MAJOR findings.** The minor items below are folded into Task 0 of Phase 3b.

## Checked by the reviewer
- **Portal functions** (`portal_kpis`, `portal_stock`, `portal_documents`, `portal_client_movements`):
  - They are security definer and take no customer id; the customer always comes from `private.portal_customer()` → `current_customer_id()`.
  - Callers who are not customers, and inactive customers, get FORBIDDEN.
  - They are revoked from anon.
- **Notifications:**
  - The select policy splits staff and customer rows by audience.
  - A user can write only their own `notification_reads` rows, and the insert check also requires that the notification is visible to them.
  - `my_*` and `mark_notifications_read` are security invoker, so RLS applies.
- **Realtime publication:** covers `stock_levels`, `inbound_receipts`, `outbound_issues` and `notifications`. `stock_movements` is not added, as intended. Realtime enforces RLS per subscriber.

## MINOR

### MINOR-1 · A portal page with no access logs an error
In the reviewer's E2E run, `portal.load_failed` ("a portal function failed") was logged once, during `admin.spec.ts`. The admin had just deactivated that customer, so FORBIDDEN is the expected result.
**Fix:**
- Treat FORBIDDEN from portal functions as "no access":
  - sign the user out;
  - redirect to `/auth/denied`;
  - log at `info`, not `error`.
- Keep the `error` level for real failures.

### MINOR-2 · Typed text can be lost when a live refresh is interrupted
This is a known limitation in the report. If the network drops during a `router.refresh()`, Next reloads the page, and anything typed into a scan or quantity field is lost.
**Fix:** `LiveRefresh` must skip or defer refreshes while any input or textarea on the page has focus or a non-empty unsaved value. It refreshes once the form is idle (submitted or cleared).
**Test:** type a quantity, trigger a stock change elsewhere → the typed value stays; after saving, the page shows the new data.

### MINOR-3 · Realtime latency is only proven on the dev server
The E2E bounds were relaxed to 15 s / 20 s because `next dev` is slow under parallel workers.
**Fix:** add `npm run test:e2e:prod`, which builds once and runs `realtime.spec.ts` against `next start`, with the **original bounds (3 s / 10 s)**. Run it in the DoD.

### MINOR-4 · The KPI count and the list it links to count different things
The "ใกล้หมดอายุ" card counts lots, but `/stock?bbdWithin=30` lists rows per location.
**Fix:** either make the link open the new per-product summary view (see 3b section F, where one row equals one product and lot), or label the card "ล็อต" and show the lot count above the list.

## Accepted
- The deviations in the report §4: the realtime tests run as their own Playwright project, the E2E merchant is used for live portal tests, `router.refresh()` for server pages, the hook hardening, and no service worker.
- **Low-stock alert race:** two movements that commit in the same instant can miss or double an alert. Accepted for now; revisit in Phase 7.
- **PWA install on a real phone:** an owner step during demo rehearsal.

## Command results (run by the reviewer)
| Command | Result |
|---|---|
| `npm run check` | pass |
| `npm run test:conc` | pass |
| `npm run test:e2e` | pass, 72/72 (4.2 min) |
| Client name scan | 0 hits (text files) |

## History rewrite and first push (2026-10-08, owner-approved)
- **What changed:** the client's name was removed from the old versions of `docs/phase-0-report.md` with `git filter-branch`. All commit hashes changed: 57 commits, `main` = `d4de85f`.
- **Backup:** the old history is in `C:\dev\fulfillment-backup-before-scrub.bundle`, outside the repo and not pushed.
- **Check:** 0 hits for the name across all refs.
- **Remote:** `origin` = `https://github.com/Mixmalaew/fulfillment.git` (private).

## สรุปภาษาไทยสำหรับเจ้าของโปรเจกต์
**เฟส 3 ผ่าน** ผมรันตรวจซ้ำเองแล้ว เทสต์บนเบราว์เซอร์ผ่าน 72/72 และตรวจแล้วว่าหน้าลูกค้าเห็นแค่ข้อมูลร้านตัวเอง ทั้งตัวเลข เอกสาร และการแจ้งเตือน

มีเรื่องเล็กที่จะแก้ในเฟส 3b
- ถ้ากำลังพิมพ์จำนวนอยู่แล้วเน็ตกระตุก ตัวเลขที่พิมพ์ค้างไว้อาจหาย
- ตัวเลขบน dashboard ให้ตรงกับรายการที่กดเข้าไปดู
- ทดสอบความเร็ว real time บนโหมดใช้งานจริงด้วย
