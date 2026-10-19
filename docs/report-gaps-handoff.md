# Report gaps handoff

Date: 2026-10-19 (Asia/Bangkok). Branch: `report-gaps`; base `main` at `a2c0c1a`.

## Needs owner action / decisions

The existing browser suite expects active seed customers `SHOP-A`, `SHOP-B` and `BRAND-DEMO`,
and their sample products. The current dev data does not meet that prerequisite: a read-only
count found zero active customers across all three expected codes. Existing tests fail selecting these
customers or finding `A-001`; the product-photo test also cannot select `BRAND-DEMO`.
Do not rerun `seed:dev` automatically: it may change existing owner data, forbidden by this prompt.
Resolve the seed-data prerequisite before requiring a green run of the entire existing suite.

Supabase security/performance advisor tools are unavailable in this session; manual catalog
checks below are not a substitute for advisor results.

Database connectivity and Chromium now work. Migration 03 fixes the portal report feature-switch
regression. The requested feature implementation is verified: the final new browser spec passed
10/10 on desktop/mobile, including live R2, search navigation, Excel and access isolation.
Lint, typecheck, 1,199 unit tests, 48 SQL files, 24 concurrency tests and build passed.
**The complete existing E2E suite is NOT green.** Its seed-data failures remain; the PLAN's
overall verification checkbox intentionally remains open. No seed data was restored or changed.

## Implemented

- Activity: optional ship-out field, import template/parser, same-reference activity validation, grouping by recipient/address/activity without a reference, inline editor, list search/display and both existing shipment Excel exports.
- Proofs: audited RLS table, staff add/remove RPCs, five-file limit, JPEG/WebP/PDF magic/size/type checks, R2 upload/cleanup, authenticated presigned redirects, staff upload/delete UI and read-only portal proof page.
- Combined report: staff/portal SQL functions, pages, filters, cursor pagination, Excel, product description, lot/BBD, earliest receipt date, recipient, activity, proof count, no money. Simple hub and portal links.
- Product description shown directly in create/edit form and labelled รายละเอียดสินค้า on form/detail.
- SQL/unit/E2E tests written, contracts/UI documentation updated, types generated from dev using the project command.

## Commits

- `072265e`: `docs(report-gaps): record blocked dev database preflight` (previous run).
- `e5d84de`: `feat(shipments): add activity, proof and allocation report RPCs`.
- `1bfd94e`: `feat(shipments): expose activities, delivery proofs and combined reports`.
- `f17c633`: `test(shipments): document verification and blocked browser runtime`.
- `eb4f41c`: `docs(report-gaps): record installed browser and unreachable dev database`.
- `6a3336d`: `fix(shipments): keep portal allocation report independent of feature switches`.
- `450f51d`: `test(shipments): keep report fixtures within code limits`.
- `6c50154`: `test(shipments): verify proof retries, isolated access and portal search`.
- `docs(report-gaps): record browser verification and seed-data blockers`: final screenshots/handoff commit containing this report; its hash is in the local branch log.

No push, remote changes or npm package changes. Owner's untracked files excluded: `assets/slide_pipeline_pdpa.png`, `prompts/simple-flow-report-gaps.md`, and `prompts/consumer-database.md` (the latter appeared during this run and was not read). No `docs/private/` or real-person spreadsheet was read; no secret value was printed or committed.

## Changed files

Database and verification:

- `supabase/migrations/20261019090001_report_gaps.sql`
- `supabase/migrations/20261019090002_report_reader_guards.sql`
- `supabase/migrations/20261019090003_portal_report_without_feature_gate.sql`
- `supabase/tests/500_shipments.test.sql`, `supabase/tests/540_report_gaps.test.sql`
- `src/types/database.ts`, `scripts/check-shipment-lines-plan.ts`

Shipment feature:

- `src/features/shipments/{actions,types,schemas,queries,shipment-file,export-columns}.ts`
- `src/features/shipments/{proof-file,proof-service,proof-queries,line-columns,line-queries,line-export}.ts`
- `src/features/shipments/components/{shipment-form,shipment-columns,shipment-import-wizard,shipment-activity,shipment-proofs,shipment-lines-report}.tsx`

Pages/routes:

- `src/app/(staff)/shipments/[id]/page.tsx`
- `src/app/(staff)/reports/{page.tsx,shipment-lines/page.tsx}`
- `src/app/(portal)/portal/{shipment-lines/page.tsx,shipments/[issueNo]/page.tsx}`
- `src/app/api/shipments/[id]/proofs/{route.ts,[proofId]/route.ts}`
- `src/app/api/{reports,portal}/shipment-lines/route.ts`

Shared/portal/products:

- `src/lib/{auth,errors,r2}.ts`
- `src/features/portal/queries.ts`, `src/features/portal/components/{portal-nav,portal-view}.tsx`
- `src/features/products/components/product-form.tsx`, `src/app/(staff)/products/[id]/page.tsx`

Tests/docs:

- `tests/unit/{shipments,report-gaps}.test.ts`
- `tests/e2e/{report-gaps.spec.ts,shipments.spec.ts,global-teardown.ts}`
- `docs/{simple-flow-contracts,simple-flow-ui,report-gaps-handoff}.md`, `PLAN.md`
- `docs/screenshots/report-gaps/{proofs,staff-report,portal-report,portal-proofs}-{desktop-chromium,mobile}.png` (eight files)

## Migrations and verification

All three new migrations listed above were applied only to dev `prwxwecmfoudzkxdnqll`. The project's guard and an extra exact-ref preflight passed. None changes existing shipment/customer/stock records. The second adds authorization guards to the recreated private helpers. The third removes only the new portal report's accidental dependency on feature_portal and explicitly requires an active customer session. Stock algorithms remain unchanged.

| Check / command | Result |
| --- | --- |
| Dev preflight | PASS: correct project, `select 1`, R2 configured |
| `npm run db:push` | PASS: all three migrations applied |
| `npm run db:types` | PASS: `Wrote src/types/database.ts` |
| `npm run lint` | PASS: exit 0, zero errors/warnings |
| `npm run typecheck` | PASS: generated routes and `tsc --noEmit`, exit 0 |
| `npm run test` | `Test Files 42 passed (42)`; `Tests 1199 passed (1199)` |
| `npm run test:db` | `48 passed, 0 failed, 48 total`, including switch-independence regression |
| `npm run build` | PASS: compiled, TypeScript passed, 134/134 static page generation steps |
| `npm run test:e2e` | `18 failed`, `1 skipped`, `17 did not run`, `189 passed (31.9m)`; details below |
| Final report-gaps E2E (desktop + mobile) | `10 passed (1.9m)`; R2 configured, no skips; includes URL/search-value assertions |
| Search-navigation + realtime run (`--no-deps`, 19 tests) | `3 failed`, `2 did not run`, `14 passed (4.7m)`; details below |
| `npm run test:conc` | `24 passed, 0 failed, 24 total` |
| E2E collection | `Total: 225 tests in 23 files` |
| `npx tsx scripts/check-shipment-lines-plan.ts` | PASS: 5,000 invented shipments / 10,000 allocations; 5.91 ms; fixtures rolled back |
| Manual security catalog checks | RLS=true; anon table access=false; direct authenticated proof writes=false; unsafe new public functions=0 |
| Final static checks after test edits | Scoped ESLint, `tsc --noEmit`, Prettier: PASS |

The actual report SELECT used `stock_shipment_allocations_idx`, `stock_receipt_product_lot_idx`, `outbound_shipments_created_idx`, `shipment_proofs_issue_idx`, and receipt/lot/product primary keys. The timing is for invented test distribution on dev, not a production SLA.

Supabase security/performance advisors: NOT RUN, no advisor tool available in this session. Manual catalog checks and RLS tests are not advisor results.

### Full browser run details

The 225-test run used the spec snapshot loaded at startup, before the fixture correction:

- 16 failures: eight existing tests on each device require the missing seed-data prerequisite.
  Locations: `admin.spec.ts:35` (no selected SHOP-A), `auth.spec.ts:118` (A-001 absent),
  `import.spec.ts:62,153` (SHOP-B absent, preview disabled), `product-photo.spec.ts:138`
  and `products.spec.ts:45` (BRAND-DEMO absent), `products.spec.ts:16` (A-001 absent),
  `products.spec.ts:108` (no selected SHOP-A).
- 2 failures: the new report spec's original fixture customer code exceeded its 20-character
  check constraint, one per device. Fixed in `450f51d`; final targeted results are reported separately.
- 1 intentional skip: the phone-bottom-bar test on desktop.
- 17 did not run: eight remaining serial report steps after the two fixture failures, plus
  nine realtime tests whose desktop/mobile project dependencies failed.
- 189 passed. The existing shipment spec passed all six steps on both devices (12/12).

No test expectation was removed, weakened or marked skipped to hide a failure. No R2 upload
step was skipped for missing configuration; R2 is configured. The full run finished its normal
global teardown before the isolated rerun started.

Chromium v1243, headless shell v1243 and FFmpeg were installed using the existing Playwright CLI.
Standalone headless launch/close passed. No npm package was added or upgraded.

### Browser fixture corrections and final coverage

After the long-code fixture failure, two selector iterations each returned `2 failed`,
`8 did not run`: required-field labels include a marker, and the activity assertion must
target the detail editor while Next retains the earlier form during navigation.

Two multipart-retry fixture iterations each returned `2 passed`, `2 failed`, `6 did not run`.
Captured Chromium request data was incomplete (first replay returned 400; then its key was
absent). The test now observes the original FormData key without changing requests, downloads
the saved compressed file, and submits those exact bytes and key to the live endpoint.

The next iteration returned `8 passed`, `2 failed`: the supposed anonymous browser context
had inherited STAFF storage state. It now explicitly starts with empty cookies/origins.
The subsequent complete report run returned `10 passed (2.2m)` and exercised genuine 401/404/403
responses, real R2 image loading, identical proof IDs on retry, report/Excel and confirmed deletion.

An extra assertion now waits for the portal search query in the URL and checks the retained
input value. This caught the test filling the old portal search box during navigation. It now
waits for the new report, scopes the textbox to it, and waits for hydration like existing tests.
The combined run also executed the nine realtime tests that the full run's dependencies blocked.

That 19-test run returned `14 passed`, `3 failed`, `2 did not run` (4.7m): six new report steps
passed, the two portal-search assertions failed before the selector fix, and their final serial
steps did not run. All nine realtime tests executed: eight passed, while
`realtime.spec.ts:532` failed because the seeded brand user's expected `90010001` product was
absent. This is another seed-data prerequisite; it was not repaired by modifying owner data.
The strengthened report spec then passed separately: **`10 passed (1.9m)`**, zero skipped or
unexecuted steps. Command:
`npm run test:e2e -- tests/e2e/report-gaps.spec.ts --project desktop-chromium --project mobile`.

Eight screenshots under `docs/screenshots/report-gaps/` cover `proofs`, `staff-report`,
`portal-report` and `portal-proofs` on `desktop-chromium` and `mobile`. All eight were visually
inspected. Desktop reports scroll horizontally; mobile rows use the existing labelled-card layout.
Only invented recipients, products and generated grey proof images are present.
The final portal screenshots were checked again after the search fix; they show the retained
activity query. Normal teardown completed after each run; the saved feature-restoration marker
was absent after the final run. Concurrency settings were restored by its runner.

### Earlier failures resolved

- First migration attempt had a CASE syntax error; fixed before applying it.
- Two normal `db:types` attempts failed to acquire a connection; later normal commands succeeded. Types were never edited by hand.
- Lint found an existing template download anchor after nested shipment routes were added; changed to existing Link with download and prefetch disabled.
- Typecheck found report-table generic inference and required fixture RPC args; fixed, later typecheck/build passed.
- Initial unit run: 41 passed / 1 failed files, 1198 passed / 1 failed tests. Template expectation needed the required ninth activity column; updated, then 1199 passed.
- Initial full SQL run: 47 passed / 1 failed / 48 total. A newly added assertion incorrectly assumed admin aal1 cannot read staff-level data. Existing `is_staff()` explicitly grants admins staff-level access; corrected the test to verify that behavior without changing authorization. Subsequent full run passed 48/48, including the final switch regression after migration 03.
- Initial EXPLAIN fixture omitted pending delivery status; corrected synthetic fixture, then plan passed. Fixtures rolled back on both attempts.
- Earlier continuations stopped on DNS/network failures and then missing Chromium, as the prompt required. Normal DB commands and browser startup now work without DNS/TLS overrides.
- The optional-feature regression first failed due to an ambiguous fixture variable and then the existing stock-tracking invariant. Corrected the fixture to turn off optional workflow switches while retaining lot/serial invariants. The resulting FEATURE_DISABLED failure exposed a real report bug; migration 03 fixed it. Targeted regression 1/1 and full SQL 48/48 now pass.

## Decisions not fixed by the request

- One authenticated proof GET route shared by staff and portal. Portal proof page resolves issue number through user RLS, without adding ids to portal_shipments.
- Generated `หลักฐาน N.pdf` labels because original filenames are not part of the requested table. Never use client filenames for object keys.
- Content-dependent object UUID seeded by random request UUID preserves identical retries. Changed content/type/note changes the key and causes RPC idempotency conflict. Retry button retains original multipart body/key.
- On RPC failure check object references before cleanup; if the reference check fails, retain the object to avoid deleting committed proof data. This can leave an orphan requiring later cleanup.
- Remove metadata first, then R2. An R2 deletion error is retryable using the same deletion key. GET URLs use existing one-hour product-photo lifetime.
- Excel includes the prescribed allocation key first; the visible table hides it. Pages show 199 rows with one lookahead; exports page through all rows up to existing 50,000 limit and 366 inclusive days.
- Christian-era dd/mm/yyyy dates match existing client reports; delivered_at is exported as its Bangkok calendar day.
- One negative movement = one report row, including different locations of a lot. Earliest receipt means product+lot provenance, not per-unit tracing; no-lot products get null.
- Null activity preserves historical ship_out request fingerprints, allowing earlier retries. Non-null activity is fingerprinted.
- File authorization distinguishes anonymous 401 from authenticated 403. Public tracking output and existing stock rules remain unchanged.

## Remaining blockers / request risks

The requested feature checks and screenshot inspection are complete. The full-suite gate remains
blocked by missing existing seed fixtures (16 failures in the full run and one additional seeded
brand-product failure in the isolated realtime run). Restore a suitable test fixture state without
overwriting owner data, then rerun the full suite. No old test was weakened or skipped to avoid
this blocker. Advisor checks still need a session with access to the dev advisor tools.

Browser development warnings also appeared on existing feature-gated pages (uncached data /
instant navigation), and Next emitted thumbnail dimension/LCP hints. Build, static checks and
the final new feature assertions passed. No unrelated routes were changed to silence these hints.

The request's heading suggests one product/lot/shipment row, while its explicit body requires one allocation movement row (including location). The implementation follows the precise body. Report shipment date is creation day as requested, not the later date when a carrier tracking number is entered.

R2 and Postgres do not share a transaction. Failed uploads can leave orphan objects if a reference
check or cleanup cannot reach its service; metadata is kept safe. Removing a proof revokes the
application endpoint immediately, while an already-issued signed URL can remain valid for its
existing one-hour lifetime.

## สรุปภาษาไทย

- เพิ่มกิจกรรมในรายการส่ง ทั้งสร้าง นำเข้า แก้ไข ค้นหา และ Excel
- แนบหลักฐานรูป/PDF ได้สูงสุด 5 ไฟล์ ลูกค้าเปิดได้เฉพาะของตัวเอง
- เพิ่มรายงานรับ-ส่งสินค้า แยกล็อต/BBD พร้อมวันที่รับเข้า และ Excel ทั้งสองฝั่ง
- แสดงรายละเอียดสินค้าในฟอร์มหลักและหน้ารายละเอียด
- migration ทั้งสามไฟล์ใช้เฉพาะ dev และสร้าง types จากฐานข้อมูลแล้ว
- lint, TypeScript, Unit 1,199 เทสต์, SQL 48 ไฟล์, Concurrency 24 เทสต์ และ build ผ่าน
- E2E ฟีเจอร์ใหม่ผ่าน 10/10 ทั้งเดสก์ท็อปและมือถือ รวม R2 จริง; ตรวจภาพหน้าจอครบ 8 ภาพ
- E2E เดิมยังติดข้อมูล SHOP-A / SHOP-B / BRAND-DEMO และสินค้าตัวอย่าง จึงยังไม่ปิดเช็กลิสต์ครบทุกชุด
- ต้องจัดข้อมูลตั้งต้นสำหรับเทสต์ให้พร้อมและรันทั้งชุดซ้ำ; ยังไม่มีเครื่องมือ Security/Performance Advisor
- ไม่ได้ push หรือเปลี่ยนข้อมูลเดิมถาวร; ไม่รัน seed ทับข้อมูลของผู้ใช้
