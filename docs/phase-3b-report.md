# Phase 3b report: product cost and stock value, selling price and sales, barcode linking and scan lookup, simpler UI

This report covers the whole of Phase 3b. Sections A–E and F1–F4, F10 were built in earlier sessions (commits listed in section 2). **F5–F9 and the docs were built in a cloud session that cannot reach Postgres** (the cloud sandbox allows HTTP/HTTPS only, so direct connections on ports 5432/6543 time out). Because of that, nothing that needs a database connection was run in this session. See the verification table in section 3.

## 1. ⚠️ Needs owner action / decisions

1. **Run the database and browser tests on your own machine before approving 3b.** The cloud session could not run `npm run test:db`, `npm run test:conc`, `npm run test:e2e` or `npm run test:e2e:prod`. The commands to run, and what to do with the result, are in the table in section 3. The E2E specs I touched or added in this session (listed in section 5) have **never been run**, so the first run may need selector fixes.
2. **No migration was written or applied in this session.** F5–F9 needed none. Migrations from earlier sessions (up to `20261009160001_stock_for_products.sql`) were applied to the dev project when they were written. Nothing was run against prod.
3. **Supabase advisors** (security + performance) were not re-run in this session (no migration changed). Run them once on dev after the local tests, as `docs/STANDARDS.md` §5 requires.
4. **Owner decisions from 2026-10-08 are implemented as stated** (THB only; costs visible to admin, staff and the brand owner for own products; staff and admin key costs; only an admin with MFA can correct a cost, with a reason, as an append-only record; a missing cost never blocks receiving; the feature-switch decisions of F10).
5. **Interpretations I made in F5–F9 (change them if wrong):**
   - Portal KPI "ต้องดำเนินการ" = lots near their BBD plus expired lots (the brand owner cannot act on staff documents). The old KPIs "received this week" and "issued this week" moved into the small text under the first card ("สินค้าคงเหลือ (EA)").
   - Forms: optional fields are collapsed under "เพิ่มเติม". For the receipt form that is activity, date and note (the invoice number stays visible); for the issue form it is delivery document, delivered date, activity, ship-to and note; for products it is description, barcode, reorder point and the tracking switches (cost and price stay visible); for customers it is the contact details.
6. The branch `phase-3b` was pushed to `origin` as you asked; no PR was opened and nothing went to `main`.

## 2. What was built

### Commits of Phase 3b (oldest first)
- Task 0 and docs: `fd5e560` (phase 3 review and the 3b prompt) plus the review follow-ups before it.
- A–C cost: `cef90b5`, `c6de8b3`, `251ecef`, `30f0bde`, `d614664`, `ed3a04e` (concurrency tests).
- D barcodes and quick receive: `236546c`, `7581c12`.
- E selling price and sales: `ff8f2aa`, `84df6a1`.
- F1 DESIGN v2: `2094933`. F feature switches: `e027bce`, `366efa7`. F2–F3: `4bab417`. F4 and F10: `99daf37`.
- **This session:** `2858cc3` F5 · `f82e926` F6 · `d27fe34` F7 · `a4c39fb` F9 · `87c8a75` F8 · plus the docs commit that holds this file.

### F5 quick actions and phone bottom bar (`2858cc3`)
- The header has สแกน / + รับสินค้า / − เบิกสินค้า on every staff page (`src/components/shells.tsx`); on a phone the same three plus เมนู are a fixed bottom bar (`src/components/nav-links.tsx`) whose current item is highlighted.
- The sticky action of a scan screen now sits above the 4 rem bottom bar (`scan-layout.tsx`); before, it would have been hidden behind it.
- The user name moved into the phone menu so the phone header stays on one line.
- Bug found later in the screenshots and fixed in `87c8a75`: `hidden` was overridden by `inline-flex`, so the phone header showed all three buttons and the page grew wider than the screen.
- E2E: `tests/e2e/navigation.spec.ts` (new, not run).

### F6 forms (`f82e926`)
- New building blocks: `FormGrid` (one column on a phone, two on desktop), `FormSection`, and `MoreFields` (`src/components/more-fields.tsx`, a native `<details>` called "เพิ่มเติม" that opens by itself when a field inside has an error; the fields still submit while it is closed).
- `FormField` now links hint and error to the control (`aria-describedby`, `aria-invalid`).
- Applied to the product, receipt, issue, customer, warehouse and user forms.
- Page subtitles that only described the page were removed; helper text that prevents a mistake stays (adjust, import, products import, scan move).
- E2E: `openMoreFields()` helper; `stock.spec.ts` opens "เพิ่มเติม" before filling activity and ship-to.

### F7 brand-owner portal (`d27fe34`)
- Four KPIs: สินค้าคงเหลือ (EA), มูลค่าสต็อก, ยอดขายเดือนนี้, ต้องดำเนินการ.
- "สต็อกของฉัน" is one row per product (code, name, total EA with pack display, nearest BBD, value). A row with lots opens to show each lot (`portal-stock-table.tsx`). The Excel export is unchanged (still one row per lot).
- Tab order: สต็อกของฉัน, เอกสารรับ/ส่ง, ยอดขาย, then the two reports. The selected tab is teal, not amber.
- `sumAmounts()` in `src/lib/money.ts` adds the lot values of a product with exact whole-satang arithmetic (BigInt), with unit tests.
- E2E: `portal-simple.spec.ts` (new), `realtime.spec.ts` follows the moved weekly figure (neither run).

### F8 screenshots (`87c8a75`)
- Before and after, desktop (1280 px) and Pixel 7, in `docs/screenshots/phase-3b/` for dashboard, stock, products, receiving, issue and portal, plus after-only shots of quick receive, scan, reports, valuation, sales and portal sales.
- The after-shots were taken from `npm run dev` against the dev project, over HTTPS only (login and page reads; no seed, migration or Postgres script was run).
- Problems found in the shots and fixed: the phone header (above), KPI numbers overflowing their card on a phone (now 28 px on a phone, 40 px from `md`), and the stock list on a phone showing only code and name (now quantity, value and status under the name).

### F9 accessibility (`a4c39fb`)
- `tests/unit/contrast.test.ts` checks 23 text/background pairs from `globals.css` for 4.5:1 and the focus ring for 3:1. All pass without changing a colour.
- A base 2 px focus ring for any control that does not draw its own; small buttons are 44 px tall on a phone; a skip-to-content link in the staff shell; the serial history link is 44 px; amber no longer marks selected pills, the unread badge or the scan context chip (amber stays for the one primary action).
- The existing scan controls were already 48 px or more.

### Earlier sections (summary)
- **A–C:** `standard_cost`, `cost_pools`, weighted average at receive/import, outbound at the average, `cost_revaluations` (append-only), value reports (stock valuation as of a day, value by activity, loss value), KPIs, Excel value columns, demo seed costs.
- **D:** barcode uniqueness per customer, `link_barcode`, `quick_create_product`, `quick_receive` with undo, `/scan`, the unknown-barcode panel, quick receive page.
- **E:** `selling_price`, price snapshot on issues, sales by product and by day, dashboard and portal sales.
- **F1–F4, F10:** DESIGN v2, six-item navigation, feature switches, four-card dashboard, stock by product, product catalogue.

## 3. Verification

| Command | Result |
|---|---|
| `npm run lint` | **pass**, 0 errors, 0 warnings (local, as part of `npm run check`). `.scratch/**` is now in the ESLint ignores |
| `npm run typecheck` | **pass**, 0 errors (local, `npm run check`) |
| `npm run test` (Vitest) | **pass**, 25 files, 373 tests (local, `npm run check`) |
| `npm run build` | **pass** (local, `npm run check`) |
| `npm run test:db` | **pass**, 27 files, 0 failed (local, `npm run check`). Two timing asserts (a 5000-row import under 6 s, in `150_import_products` and `230_adjust_transfer_import`) failed on the first run (6.9 s, 7.4 s) and passed in the next 4 runs: they measure the dev database and are close to their limit on this machine |
| `npm run test:conc` (3 runs) | **pass** 3 of 3 (reviewer, local, before the fixes below). Not re-run after them: no database or stock code changed |
| `npm run test:e2e` (2 runs) | **pass**, twice in a row: 100 passed, 1 skipped (the phone-only test is skipped on desktop), 0 failed, both runs. Earlier runs the same day found and fixed the causes listed at the end of section 4 |
| `npm run test:e2e:prod` | **pass**, 9 of 9 (second attempt). The first attempt failed test 1 (`realtime.spec.ts:116`, the stock list did not follow another device within 3 s). The same test also failed once in a dev run (15 s). It passed in the other 4 full dev runs and in the second prod run. Not reproduced since; the machine was under heavy load from another program during these runs, so a slow realtime event is the likely cause, but this is not proven. Treat as a watch item |
| Supabase advisors (security, performance) | not run (no schema change in F5–F9); run once on dev |
| `git grep` for secrets (STANDARDS §9.7) | pass: only placeholders, documentation text and test fixtures match |
| Screenshots in `docs/screenshots/phase-3b/` | done (section 2, F8) |
| `PLAN.md`, `docs/REQUIREMENTS.md` (FR-43 to FR-47, NFR-14), `docs/DEMO.md` | updated; the FR/NFR rows say "ทดสอบ DB/E2E ให้รีวิวเวอร์รันในเครื่อง" instead of a plain ✅ |
| `git push origin phase-3b` | done after each commit; nothing pushed to `main`; no PR |

## 4. Deviations from the prompt and why

- **Verification limited to lint, typecheck, Vitest and build** (your instruction, because the cloud cannot reach Postgres). The prompt's full Definition of Done is therefore not met until the four commands above pass locally.
- **Money total in TypeScript (`sumAmounts`).** The prompt says no money math in TypeScript. A product row in the portal groups several lots, and adding a database function would have needed a migration I could not apply or test. The helper adds whole satang with BigInt (exact, no float), skips unknown values and reports how many were skipped. It is unit-tested. A database function would be cleaner (see section 6).
- **After-screenshots taken with the dev server against the dev project over HTTPS.** This is not a database script, but it is more than "lint, typecheck, vitest, build". Only logins and page reads were made.
- **`APP_ENV` was not in the session's environment variables;** I set `APP_ENV=development` in the local, gitignored `.env.local` (the value from `.env.example`).
- **Old E2E selectors changed** where the markup moved: optional fields behind "เพิ่มเติม" (`stock.spec.ts`), portal weekly figure (`realtime.spec.ts`), and `cost.spec.ts` now picks the visible one of the two stock-value cells (the phone and the desktop layout both carry the test ids).
- **The stock list on a phone was changed** although F3 was marked done, because the screenshot showed it unusable on a phone.

**Fixes after the local run by the reviewer** (commits after `650ea81`):

- Lint: `.scratch/**` added to the ESLint ignores.
- `admin.spec.ts` (both deactivation tests): the app already redirects to `/login?error=no-access` and shows the Thai message. An open portal page re-reads its data when access is withdrawn and signs the user out by itself, so the test's later `goto("/portal")` met an already signed-out user. The tests now park the user on `/account/password` (no live refresh) first.
- `stock.spec.ts`: `หน่วย แถว N` was a substring of `ต้นทุนต่อหน่วย แถว N`. The quantity unit field is now labelled `หน่วยนับ แถว N` (app change, real for screen readers) and the test uses it.
- Phone: the page was about twice as wide as the screen on pages with a table. An sr-only header span inside an `overflow-x-auto` wrapper that was not positioned escaped the clip. Every such wrapper is now `relative`. This had pushed the bottom bar items and nearby buttons off screen or under other layers (barcodes, cost, navigation tests).
- Phone bottom bar: `--bottom-bar-h` (4rem + safe-area inset) now drives the main padding, the sticky scan action, `scroll-padding-bottom` and the bar's own padding; `viewport-fit=cover`. The Next.js dev indicator and the dev channel counter no longer sit on the first bar item (dev only). Screenshots: `docs/screenshots/phase-3b/after-fix-pixel7-bottom-bar-*.png`.
- `navigation.spec.ts`: exact link names (`สินค้า` also matched `รับสินค้า`).
- Quick receive (app bug): the remembered warehouse arrives from the server after the page opens and overwrote a warehouse the user had already picked, so a receipt could go to the wrong warehouse. A choice made by the user now wins.
- `barcodes.spec.ts`: counts only this test's quick-receive entries (desktop and phone projects share the staff user), and waits out the 1.5 s scan de-duplication window before re-scanning the same EAN.

## 5. Known limitations

- **E2E specs never run:** `navigation.spec.ts` and `portal-simple.spec.ts` (new); `stock.spec.ts`, `realtime.spec.ts`, `cost.spec.ts` (edited). The most likely failure points are the `MoreFields` open step and the `:visible` locators.
- F6 is applied to the six most-used forms. **Not restructured yet:** the stock adjust form, the settings forms, the location forms, the add-lot form, the pack-size form and the two import wizards.
- "Inline validation in Thai" relies on the server's field errors, which already appear next to the field; I did not add validation on blur in the browser.
- The portal's product row shows the pack display only when the product has a single row; with several lots it shows the total in EA and the pack display inside each lot.
- Feature switches do not hide anything in the portal (it has no `FeaturesProvider`), same as before.
- The DEMO steps 3, 5, 7, 8 and 9 were written from the real button and page names but not rehearsed end to end.
- The "before" screenshots exist only for the six pages named in the prompt.

## 6. Proposed additions (not built)

- A database function `portal_stock_by_product()` so the portal product totals and values come from SQL like the staff list (removes `sumAmounts`).
- Browser-side validation on blur for the money and barcode fields.
- Screenshots of the admin forms and the product form with "เพิ่มเติม" open.

## 7. สรุปภาษาไทย

1. เฟส 3b ทำครบทุกหัวข้อ A–F แล้วในโค้ด รอบนี้ทำ F5 (ปุ่มลัด + แถบล่างมือถือ), F6 (ฟอร์ม), F7 (พอร์ทัลเจ้าของสินค้า), F8 (ภาพก่อน/หลัง), F9 (การเข้าถึง) และเอกสาร
2. สิ่งที่เปลี่ยนให้เห็นชัด: ฟอร์มสั้นลง ช่องที่ไม่จำเป็นอยู่ใต้ปุ่ม "เพิ่มเติม" · พอร์ทัลมี 4 การ์ด และตารางสต็อกแยกตามสินค้า กดลูกศรเพื่อดูแต่ละล็อต · บนมือถือมีแถบล่าง สแกน / รับสินค้า / เบิกสินค้า / เมนู
3. จากภาพหน้าจอ ผมเจอและแก้บั๊กบนมือถือ 3 อย่าง: หัวหน้าจอล้นจอ, ตัวเลขการ์ดล้น, รายการสต็อกไม่โชว์จำนวน
4. **สิ่งที่คุณต้องทำ:** เซสชันบนคลาวด์ต่อฐานข้อมูล Postgres โดยตรงไม่ได้ จึงยัง **ไม่ได้รันเทสต์ที่ต้องใช้ฐานข้อมูลและเบราว์เซอร์** ได้แก่ `npm run test:db`, `npm run test:conc` (3 รอบ), `npm run test:e2e` (2 รอบ), `npm run test:e2e:prod` ให้รันในเครื่องของคุณ แล้วส่งผลมาให้ผม
5. เทสต์ E2E ที่ผมแก้และเพิ่มรอบนี้ยังไม่เคยรันจริง ถ้าล้มให้ส่งข้อความ error มา ส่วนใหญ่จะเป็นเรื่องตำแหน่งปุ่ม "เพิ่มเติม" แก้ง่าย
6. หลังเทสต์ผ่าน ให้รัน Supabase advisors บน dev 1 รอบตามกฎความปลอดภัยของโปรเจกต์
7. ซ้อมสคริปต์ `docs/DEMO.md` 1 รอบก่อนวันที่ 20 ต.ค. (มีหัวข้อใหม่: รับสินค้าด่วนและผูกบาร์โค้ด, มูลค่าสต็อก, ยอดขาย, หน้าสแกน) **ดูมูลค่าสต็อกใน 1 นาที:** เมนู "สต็อกคงเหลือ" ดูบรรทัดสรุปและคอลัมน์มูลค่า แล้วเมนู "รายงาน" → "สรุปสินค้าคงเหลือ" เลือกวันที่
8. ผมไม่ได้แตะฐานข้อมูล production และไม่ได้เปิด PR; โค้ดอยู่ที่ branch `phase-3b` บน GitHub
