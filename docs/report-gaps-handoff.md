# Report gaps handoff

Date: 2026-10-19 (Asia/Bangkok). Branch: `report-gaps`; base `main` at `a2c0c1a`.

## Needs owner action / decisions

Restore network access from this machine to the configured Supabase dev database, then resume on
the same branch. The resumed preflight failed with `ENOTFOUND`; the Windows DNS query and Node's
`dns.resolve4` could resolve the pooler hostname, but Node's system `dns.lookup` could not. A
temporary process-only fallback using that hostname's current DNS A records then failed to connect
with `ENETUNREACH`. No fixed IP, database URL, TLS setting or repository configuration was changed.
The temporary helper was removed. Do not send credentials in chat.

Chromium is now installed: `npx playwright install chromium` completed successfully, including
Chromium v1243, headless shell v1243 and FFmpeg. No npm package was added or upgraded.
Standalone headless Chromium launch and close: **PASS**.

**INCOMPLETE: stopped at database environment failure. This branch is not ready.** The hard rule in
`prompts/simple-flow-report-gaps.md` section 1 says: “If the database or a test cannot run in your
environment, STOP and say so in the report.” The test results below describe the earlier resumed
implementation run, when database connectivity worked; they are not new results from this retry.

### Latest continuation attempt

- Continued on `report-gaps` at the user's request; installed the previously missing browser runtime.
- Exact allowed project ref and existing dev guard passed before connection attempts.
- Database preflight: failed twice with `ENOTFOUND`; temporary DNS-resolution fallback failed with
  `ENETUNREACH`. No query, SQL regression, migration or feature change executed in this attempt.
- All earlier known unfinished work, including the portal report's feature-switch defect, remains.
- Handoff-only commit for this attempt: `docs(report-gaps): record installed browser and unreachable dev database`.

## Implemented

- Activity: optional ship-out field, import template/parser, same-reference activity validation, grouping by recipient/address/activity without a reference, inline editor, list search/display and both existing shipment Excel exports.
- Proofs: audited RLS table, staff add/remove RPCs, five-file limit, JPEG/WebP/PDF magic/size/type checks, R2 upload/cleanup, authenticated presigned redirects, staff upload/delete UI and read-only portal proof page.
- Combined report: staff/portal SQL functions, pages, filters, cursor pagination, Excel, product description, lot/BBD, earliest receipt date, recipient, activity, proof count, no money. Simple hub and portal links.
- Product description shown directly in create/edit form and labelled รายละเอียดสินค้า on form/detail.
- SQL/unit/E2E tests written, contracts/UI documentation updated, types generated from dev using the project command.

## Known defect / immediate next step

`public.portal_shipment_lines` calls existing `private.portal_customer()`, which checks `feature_portal`. This violates the requirement that both new report functions have no feature switch. Existing portal functions should retain their switch behavior.

A regression assertion was added at the END of `540_report_gaps.test.sql` AFTER the successful 48-file SQL run. It turns all features off inside the rollback transaction and checks both new reports. **That last assertion has not run**; inspection shows the portal assertion will currently raise `FEATURE_DISABLED`. After database connectivity is restored, run the regression to capture failure, then fix only the new portal report with a NEW migration using explicit active-customer authorization without that feature-gated helper. Do not edit applied migrations.

## Commits

- `072265e`: `docs(report-gaps): record blocked dev database preflight` (previous run).
- `e5d84de`: `feat(shipments): add activity, proof and allocation report RPCs`.
- `1bfd94e`: `feat(shipments): expose activities, delivery proofs and combined reports`.
- `f17c633`: `test(shipments): document verification and blocked browser runtime`.

No push, remote changes or npm package changes. Owner's untracked files excluded: `assets/slide_pipeline_pdpa.png`, `prompts/simple-flow-report-gaps.md`, and `prompts/consumer-database.md` (the latter appeared during this run and was not read). No `docs/private/` or real-person spreadsheet was read; no secret value was printed or committed.

## Changed files

Database and verification:
- `supabase/migrations/20261019090001_report_gaps.sql`
- `supabase/migrations/20261019090002_report_reader_guards.sql`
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

## Migrations and verification

Both new migrations listed above were applied only to dev `prwxwecmfoudzkxdnqll`. The project's guard and an extra exact-ref preflight passed. Neither migration changes existing shipment/customer/stock records. The second adds authorization guards to the recreated private helpers; stock algorithms remain unchanged.

| Check / command | Result |
| --- | --- |
| Dev preflight | PASS: correct project, `select 1`, R2 configured |
| `npm run db:push` | PASS: both migrations applied |
| `npm run db:types` | PASS: `Wrote src/types/database.ts` |
| `npm run lint` | PASS: exit 0, zero errors/warnings |
| `npm run typecheck` | PASS: generated routes and `tsc --noEmit`, exit 0 |
| `npm run test` | `Test Files 42 passed (42)`; `Tests 1199 passed (1199)` |
| `npm run test:db` | `48 passed, 0 failed, 48 total`, BEFORE the final switch-independence assertion |
| `npm run build` | PASS: compiled, TypeScript passed, 134/134 static page generation steps |
| `npm run test:e2e` | FAILED in global setup, missing Chromium; no tests started |
| E2E collection | `Total: 225 tests in 23 files`; zero executed in failed launch |
| `npx tsx scripts/check-shipment-lines-plan.ts` | PASS: 5,000 invented shipments / 10,000 allocations; 5.91 ms; fixtures rolled back |
| Manual security catalog checks | RLS=true; anon table access=false; direct authenticated proof writes=false; unsafe new public functions=0 |

The actual report SELECT used `stock_shipment_allocations_idx`, `stock_receipt_product_lot_idx`, `outbound_shipments_created_idx`, `shipment_proofs_issue_idx`, and receipt/lot/product primary keys. The timing is for invented test distribution on dev, not a production SLA.

Supabase security/performance advisors: NOT RUN, no advisor tool available in this session. Manual catalog checks and RLS tests are not advisor results. Concurrency tests were not run before the required stop; stock algorithms were not changed.

R2 is configured, but actual photo upload/view/delete and all other E2E assertions remain UNVERIFIED. No individual upload step was skipped: the entire suite failed before tests started. Screenshots have not been produced or inspected; the spec is prepared to save desktop/mobile staff/portal report and proof screenshots. The failed setup's settings-restoration marker was checked afterwards and was absent (no pending restoration file). No spec fixtures were created because browser launch failed before seed-user login and spec `beforeAll`.

### Earlier failures resolved

- First migration attempt had a CASE syntax error; fixed before applying it.
- Two normal `db:types` attempts failed to acquire a connection; later normal commands succeeded. Types were never edited by hand.
- Lint found an existing template download anchor after nested shipment routes were added; changed to existing Link with download and prefetch disabled.
- Typecheck found report-table generic inference and required fixture RPC args; fixed, later typecheck/build passed.
- Initial unit run: 41 passed / 1 failed files, 1198 passed / 1 failed tests. Template expectation needed the required ninth activity column; updated, then 1199 passed.
- Initial full SQL run: 47 passed / 1 failed / 48 total. A newly added assertion incorrectly assumed admin aal1 cannot read staff-level data. Existing `is_staff()` explicitly grants admins staff-level access; corrected the test to verify that behavior without changing authorization. Subsequent full run passed 48/48 before the final new switch regression.
- Initial EXPLAIN fixture omitted pending delivery status; corrected synthetic fixture, then plan passed. Fixtures rolled back on both attempts.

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

## Remaining work / request risks

1. Restore dev database connectivity (Chromium is installed), resume, run the new failing switch regression, add a new migration for the portal report, regenerate types and rerun required verification on final code.
2. Complete browser/R2/portal isolation/Excel tests, inspect desktop/mobile screenshots, fix actual failures and run advisors if access becomes available.
3. Update this report and mark the PLAN verification checkbox complete only after the work actually passes.

The request's heading suggests one product/lot/shipment row, while its explicit body requires one allocation movement row (including location). The implementation follows the precise body. Report shipment date is creation day as requested, not the later date when a carrier tracking number is entered.

## สรุปภาษาไทย

- เรื่องที่ต้องทำก่อน: ให้เครื่องเชื่อมต่อฐานข้อมูล Supabase dev ได้ แล้วให้ทำต่อบน branch เดิม
- ติดตั้ง Chromium สำหรับ Playwright สำเร็จแล้วในรอบล่าสุด โดยไม่เปลี่ยน npm packages
- เพิ่มโค้ดกิจกรรม หลักฐานการส่งมอบ รายงานแยกล็อต/BBD และรายละเอียดสินค้าแล้ว
- migration สองไฟล์ขึ้นเฉพาะ dev แล้ว และสร้าง types จากฐานข้อมูลจริง
- lint, TypeScript, Unit 1,199 เทสต์ และ build ผ่าน; SQL เคยผ่าน 48 ไฟล์ก่อนเพิ่ม assertion ล่าสุด
- E2E ยังไม่ได้เริ่มเทสต์ใหม่ รอบล่าสุดติดการเชื่อมต่อฐานข้อมูล (`ENOTFOUND` / `ENETUNREACH`)
- มีบั๊กค้าง: รายงานลูกค้ายังพึ่งสวิตช์ Portal ต้องแก้ด้วย migration ใหม่และทดสอบซ้ำ
- งานยังไม่ครบตาม prompt; ไม่ได้ push หรือแก้ข้อมูลเดิมของผู้ใช้
