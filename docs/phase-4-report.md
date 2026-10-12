# Phase 4 report: orders, picking, packing, shipping, returns, public tracking, portal orders

## 1. Needs owner action / decisions

1. **Photos at packing and mail-out (ส่งชุดใหญ่) are not built.** By your decision they move to Phase 6 (R2 photo upload, `order_photos`, mail-out batches, shipping labels). Packing only needs every line fully picked. Say this at the demo (Thai wording in §8).
2. **Create the real secret for public tracking on every other environment.** `TRACKING_IP_HMAC_SECRET` was generated into `.env.local` (never printed). `.env.example` only has a placeholder. Production (Vercel) needs its own value: generate it with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` and paste it into the Vercel environment variables page yourself. Without it the app refuses to start (env validation).
3. **Rehearse the new demo segment once** (`docs/DEMO.md` item 7, 3 minutes) after `npm run demo:prepare`. I ran every step of it through the automated browser tests, but I could not do it by hand on a phone.
4. **Run the client-name scan yourself** (I may not read `docs/private/`): `git grep -i "<client name>"` must print nothing. I only used fictional names (`BRAND-DEMO`, `SHOP-A`, `DEMO-…` orders, masked-looking recipients).
5. **Decisions I made that you may want to change** (all in §4): a returned good unit goes to RECEIVING by default (staff may pick a storage shelf) and a damaged one to the DAMAGED location; an order is cancelled with a reason of at least 5 characters; the public tracking limit is 10 searches per minute and 100 per day per visitor, 2000 per minute for everyone.
6. **Database backup and restore scripts need the PostgreSQL client tools** (`pg_dump`, `psql`). This computer does not have them, so the dump itself was not run (the pure parts are unit-tested). Install PostgreSQL client 17 before relying on `npm run db:backup` (see `docs/portability.md`).
7. **Still open from before:** create the private GitHub repository (nothing has been pushed, as instructed).
8. **Advisors (dev):** no security ERROR. The new WARNs are the 10 new customer-callable `SECURITY DEFINER` functions in §3 (each checks the caller's role inside and has a test that a customer gets `FORBIDDEN`). `auth_leaked_password_protection` is still off (a Supabase dashboard setting on the Pro plan, from Phase 0).

## 2. What was built

**Task 0 (Phase 3b review follow-ups and the portability pack)**
- MINOR-1: the 5000-row import timing tests build the payload before the clock starts, time only the RPC call, fail at the 8 s limit and print a `TIMING` notice (`scripts/run-db-tests.ts` shows it).
- MINOR-2: `realtime.spec.ts:116` ran 10 of 10 green with `--repeat-each=10` in dev and in prod mode on an idle machine (follow time 0.9 to 1.5 s against the 3 s bound). The earlier failures came from machine load. The test now records its follow time, a trace is kept on failure, and `test:e2e:prod` forwards extra arguments.
- Portability pack: `docs/portability.md` (touchpoints with file paths, replacements, effort, cutover, Thai summary), `npm run db:backup` / `npm run db:restore` (`scripts/db-backup.ts`, `scripts/db-restore.ts`, `scripts/lib/pg-tools.ts`; restore refuses the dev project and any hosted Supabase database), the database size meter on `/admin/settings` (`public.admin_db_size()`, `src/lib/db-size.ts`, `src/features/settings/components/db-size-card.tsx`, warning from 70% of 500 MB), `src/lib/db/*` helpers, and the "Proposed, not yet enforced" rule in `docs/STANDARDS.md`.

**Database** (`supabase/migrations/20261010090001` to `20261010100008`)
- `orders_core`: `orders`, `order_items`, `order_picks`, `order_pick_serials`, `returns`, `return_items`, `rate_limits`; RLS (customers read their own orders, lines and returns only; picks, pick serials and counters are staff-only; all writes go through RPCs); 14:00 Bangkok SLA cut-off (`private.compute_sla_due`, due at 23:59:59); status transition list (`private.assert_transition`); random tracking code (12 characters, no look-alikes) and `O-` QR code; real `reserved` and `available` in `v_product_stock_summary`.
- `apply_movement_order_prices`: pick, unpick and return movements carry the price snapshot and a negative revenue for unpick and return.
- RPCs: `create_order`, `import_orders` (all-or-nothing, availability checked across the whole file), `available_for_products`, `pick_item`, `unpick_item`, `mark_packed`, `mark_shipped`, `cancel_order`, `order_pick_suggestions`, `receive_return`. Reservations are serialised per product with advisory locks, FEFO suggestions never offer expired lots, a non-FEFO lot needs a reason, serial products work end to end.
- Goods issues may not take reserved stock (`issue_respects_reservations`). Sales reports and the portal sales count `issue + pick - unpick - return`.
- Reports and dashboard: `report_orders_summary`, `report_sla`, `report_sla_daily`, `report_returns`, `dashboard_order_kpis`, `dashboard_order_actions`.
- Public tracking: `track_gate` (rate limit), `track_lookup` (masked answer), `rate_limit_hit`; callable by `service_role` only. Realtime publication includes `orders`.

**App**
- Staff: `/orders` (hub with tabs ออเดอร์ / ใบเบิก (ส่งเป็นชุด) / แพ็ก/ส่ง), `/orders/new`, `/orders/[id]` (timeline, cancel, tracking code), `/orders/[id]/pick` (scan location then product, wrong product buzzes, FEFO reason), `/pack`, `/ship`, `/orders/import` (Excel/CSV with row errors), printable packing slip and pick list (`src/app/(print)/orders/…`), `/returns`, `/returns/new`, `/reports/orders`, `/reports/sla`, `/reports/returns` with Excel export (`src/app/api/reports/*`, `src/app/api/orders/*`).
- Dashboard: order items in "ต้องดำเนินการ" and an order status strip, live through the `orders` subscription.
- Portal: `/portal/orders`, `/portal/orders/[id]` (timeline, items, carrier, copyable tracking link; another customer's id gives the Thai 404), `/portal/returns`.
- Public: `/track` and `/track/[code]` with a masked recipient, strict headers (`next.config.ts`), and a 429 page from `src/proxy.ts`. Unknown, malformed and disabled codes give the same answer.
- Libraries: `src/lib/carriers.ts` (10 carriers with optional tracking URL templates), `src/lib/order-sla.ts`, new error codes in `src/lib/errors.ts`, `TRACKING_IP_HMAC_SECRET` in env validation.
- Seeds: `seed:dev` creates BRAND-DEMO and SHOP-A orders in every status (one overdue, one returned); `demo:prepare` creates one fresh pending order to pick live. `seed:dev` no longer fails on a second run.
- Screenshots: `docs/screenshots/phase-4/` (desktop and Pixel 7), made by `scripts/phase4-screenshots.ts`.

## 3. Verification

| Check | Result |
|---|---|
| `npm run check` (lint, typecheck, unit, DB, build) | pass · lint 0 warnings · typecheck 0 errors · 31 files / 492 unit tests · 34 DB test files, 0 failed · build ok |
| `npm run test:conc` (3 runs in a row) | pass · 16/16, 16/16, 16/16 (includes 20 parallel orders against 10 available: exactly 10 succeed) |
| `npm run test:e2e`, run 1 | pass · 124 passed, 0 failed (desktop, mobile and the realtime project; 11.9 min) |
| `npm run test:e2e`, run 2 (back to back) | pass · 124 passed, 0 failed (10.0 min) |
| `npm run test:e2e:prod` | pass · build, then the 9 realtime tests with the original 3 s / 10 s bounds against `next start`: 9 passed (1.4 min) |
| Advisors (dev) | security: no ERROR; WARN only for the 10 new `SECURITY DEFINER` functions callable by signed-in users (`admin_db_size`, `available_for_products`, `cancel_order`, `create_order`, `import_orders`, `mark_packed`, `mark_shipped`, `pick_item`, `receive_return`, `unpick_item`; each role-checked inside and tested). INFO: `rate_limits` has RLS and no policy on purpose (deny all, like `idempotency_keys`). Performance: only INFO "unused index" (foreign-key indexes of new tables that have little data yet; STANDARDS requires them). |
| Secret scan (DoD item 7) | only placeholders in `.env.example`, fake values in unit tests, and words in docs and comments; no key, token or real connection string |
| Screenshots | 32 files in `docs/screenshots/phase-4/` (desktop 1280 and Pixel 7): orders hub, order detail, pick screen, wrong-product scan, packing station, shipping scan, returns list and form, dashboard, SLA report, public tracking valid / invalid / rate-limited, portal orders, order detail and returns |
| `git status` | clean after the last commit; nothing pushed; `docs/private/` never read |

### Isolation proof (every new customer-reachable table or function)

"Customer-reachable" means a signed-in customer (or an anonymous visitor) can reach it through PostgREST or a page. Test files are in `supabase/tests/` unless a path is given.

| Object | What a customer / visitor can do | Test that proves cross-customer access is denied |
|---|---|---|
| `orders` | select own rows only | `400_orders_core`: A sees only its own order; "customer A cannot see the order of B"; "customer B cannot see the order of A"; anonymous gets `permission denied`; no customer insert/update/delete. E2E `orders.spec.ts` test 9 and test 10 (portal, another merchant's order is a 404; staff pages closed to customers) |
| `order_items` | select own lines only | `400_orders_core`: "customer A sees only its own lines"; writes blocked for everyone |
| `order_picks`, `order_pick_serials` | nothing (staff only) | `400_orders_core`: "customer A cannot see picks / pick serials"; anonymous denied |
| `returns`, `return_items` | select own rows only | `400_orders_core`: A sees only its own return and lines; "customer B cannot see the return of A"; returns are immutable (`IMMUTABLE_RECORD`). E2E `orders.spec.ts` test 9 (portal returns) |
| `rate_limits` | nothing | `400_orders_core` and `450_tracking`: `permission denied for table rate_limits` for anon, customers and staff |
| `v_product_stock_summary` (now with `reserved` / `available`) | own products only (security invoker) | `400_orders_core`: customer A sees its own product row, "customer B cannot see the product (and its reserved units) of A"; staff sees the real reserved count |
| `create_order`, `import_orders`, `available_for_products` | `FORBIDDEN` | `410_order_create`: customer gets `FORBIDDEN` for all three; anon gets `permission denied`; another customer's SKU or product is `PRODUCT_NOT_FOUND` |
| `pick_item`, `unpick_item`, `mark_packed`, `mark_shipped`, `cancel_order`, `order_pick_suggestions` | `FORBIDDEN` | `420_order_flow`: loop over all six calls as a customer (`FORBIDDEN`) and as anon (`permission denied`); private helpers (`product_reserved`, `compute_sla_due`) are not callable |
| `receive_return` | `FORBIDDEN` | `430_returns`: customer `FORBIDDEN`, anon `permission denied`; a product, lot or location of another customer is `NOT_FOUND` / `LOT_NOT_FOUND` |
| `report_orders_summary`, `report_sla`, `report_sla_daily`, `report_returns`, `dashboard_order_kpis`, `dashboard_order_actions` | `FORBIDDEN` | `440_order_reports`: all six as a customer give `FORBIDDEN`; anon `permission denied`; a staff report filtered to another customer returns 0 rows |
| `portal_sales_by_product`, `portal_kpis` (now count orders) | own sales only | `440_order_reports`: the merchant sees its 7 units and 140.00; "another merchant sees none of it"; "another merchant has no sales" |
| `track_lookup`, `track_gate`, `rate_limit_hit` | not callable by `anon` or `authenticated` (only `service_role`, from the server) | `450_tracking`: `permission denied` as authenticated, customer and anon; exact public key set, masked recipient, same answer for unknown, malformed and disabled codes; limits 10/min, 100/day, 2000/min. Unit `tests/unit/tracking-caller.test.ts`; E2E test 8 (limit of 10 per minute) |
| `admin_db_size` | admin only | `390_db_size`: customer and staff `FORBIDDEN`, admin at aal1 refused, anon `permission denied`. E2E `admin.spec.ts` |
| Portal pages `/portal/orders`, `/portal/orders/[id]`, `/portal/returns` | own data; other id = 404 | E2E `orders.spec.ts` test 9 (live status, copyable link, not another merchant's order) and test 10; `auth.spec.ts` role boundaries |

## 4. Deviations from the prompt and why

- **Customer-facing order data is read straight from the tables through RLS** (like the existing portal pages) instead of new `portal_*` functions for orders. RLS already limits rows to the customer, the tests above prove it, and it needs no extra `SECURITY DEFINER` function.
- **Returned good units default to RECEIVING** (a storage location of the warehouse can be chosen on the return form); damaged units always go to the DAMAGED location and do not count as sellable. The prompt only says good units go back into stock; the default lets a person check them before they go to a shelf. Destroying stock (FR-71 "ทำลาย") is not a return condition (`good` / `damaged` only): use the existing stock adjustment.
- **FR-73 (a per-customer return policy) is not built.** The condition is chosen per returned line instead. Listed under deferred.
- **Two reserved-stock rules beyond the prompt:** goods issues (`issue_stock`) refuse to take stock that is reserved by an order (`INSUFFICIENT_AVAILABLE`), and the stock summary shows real reserved and available. Without it an issue could oversell an order.
- **SHOP-A now has seeded stock** (it needs some for its demo orders). Because of this I changed `auth.spec.ts` "customer A": it now expects SHOP-A's own `A-001` row instead of the empty state, and still checks that no BRAND-DEMO row appears.
- **Pick screen counter does not wrap on a phone** (`whitespace-nowrap`), found while taking the Pixel 7 screenshots.
- **Merged theme:** the Pinnacle theme branch (`origin/phase-4-theme`) was merged into `main` by the coordinator while I worked. I re-ran the whole Definition of Done on the merged code and retook the Phase 4 screenshots.

## 5. Known limitations

- Batch pick lists group several orders on one printed sheet; there is no scan flow for a multi-order batch pick (each order is picked on its own screen).
- Order import reads `.xlsx` and `.csv` only; a file larger than the import limit is refused with a Thai message.
- Public tracking shows the shipping state and the carrier tracking number only; it does not call the carrier's API.
- Rate limiting is per visitor address as seen by the proxy (`x-forwarded-for`); behind a shared office address one visitor can use up the limit of everyone there.
- `npm run db:backup` / `db:restore` were not run end to end (no PostgreSQL client tools here, no Docker); the manual test is written in `docs/portability.md`.
- Dev-only Next.js notes (instant UI hints) still appear in the server log.

## 6. Deferred items

- Packing photos on R2 (`order_photos`, upload, delete, orphan clean-up), shipping labels and mail-out batches: Phase 6 (owner decision).
- FR-73 per-customer return policy; FR-60 to FR-65 mail-out; FR-23 serial stickers (from Phase 2).
- A scan-driven batch pick across several orders.

## 7. Proposed additions (not built)

- An email or LINE message to the buyer when the order ships, using the tracking link.
- Carrier API status sync for the public tracking page.
- A daily job that lists orders overdue against the SLA and notifies the manager.
- Move the E2E suite and `test:e2e:prod` into CI.

## 8. สรุปภาษาไทย

- **เฟส 4 เสร็จแล้ว:** สร้างออเดอร์ (พิมพ์เองหรือนำเข้าจาก Excel) ระบบจองสต็อกให้ทันที ถ้าของไม่พอจะปฏิเสธทั้งออเดอร์ ไม่จองครึ่งเดียว และกัน "ขายเกิน" แม้สองคนสั่งพร้อมกัน (ทดสอบแล้ว: สั่ง 20 ออเดอร์พร้อมกันทั้งที่มีของ 10 ได้ 10 ออเดอร์พอดี)
- **หยิบ → แพ็ก → ส่ง:** สแกนตำแหน่งแล้วสแกนสินค้า ถ้าสแกนผิดสินค้า หน้าจอแดงและมีเสียงเตือน ระบบแนะนำล็อตที่หมดอายุก่อน (FEFO) ไม่แนะนำของหมดอายุ แพ็กได้เมื่อหยิบครบ ส่งแล้วใส่เลขพัสดุ เลือกขนส่งได้ 10 เจ้า
- **รับคืนของ:** สแกนพัสดุตีกลับ เลือกของดีหรือของเสียต่อรายการ ของดีกลับเข้าสต็อก (ปกติเข้าจุดรับของเพื่อตรวจก่อนขึ้นชั้น เลือกชั้นเองก็ได้) ของเสียแยกเก็บไม่นับเป็นยอดพร้อมขาย
- **ลูกค้า (เจ้าของสินค้า):** เห็นออเดอร์ของตัวเองและสถานะสดๆ ไม่ต้องกดรีเฟรช คัดลอกลิงก์ติดตามพัสดุส่งให้ผู้ซื้อได้ ดูของร้านอื่นไม่ได้ (ทดสอบแล้วทุกตาราง ดูตารางพิสูจน์ในข้อ 3)
- **หน้าเช็คพัสดุสาธารณะ** (`/track/รหัส`): ผู้ซื้อไม่ต้องล็อกอิน เห็นสถานะกับชื่อผู้รับที่ปิดบังบางส่วน ไม่เห็นที่อยู่หรือเบอร์โทร เดารหัสไม่ได้ และค้นถี่เกินไป (เกิน 10 ครั้งต่อนาที) จะถูกบล็อกชั่วคราว
- **รายงาน:** สรุปออเดอร์ การส่งทันเวลา (SLA ตัดรอบ 14:00 น. ต้องส่งภายในวันเดียวกัน) และการรับคืน ดาวน์โหลดเป็น Excel ได้ แดชบอร์ดมีออเดอร์ที่ค้างและเลยกำหนดเด่นชัด
- **สิ่งที่จะบอกที่ Demo:** รูปถ่ายตอนแพ็กและการส่งชุดใหญ่ (Mail-out) ยังไม่ทำในเฟสนี้ ตามที่คุณตัดสินใจ จะทำในเฟส 6 ตอนนี้แพ็กได้เมื่อหยิบครบทุกรายการ
- **Demo ใหม่ 3 นาที** (`docs/DEMO.md` หัวข้อ 7): ออเดอร์ → หยิบ (สแกนผิดมีเสียงเตือน) → แพ็ก → ส่ง → ลูกค้าเห็นสถานะเปลี่ยนสด + เปิดหน้าเช็คพัสดุ รวมทั้งงาน Demo ประมาณ 15 นาที (ข้ามหัวข้อ 4 และ 12 เหลือประมาณ 13 นาที) เตรียมด้วย `npm run demo:prepare` ก่อนทุกครั้ง
- **สิ่งที่คุณต้องทำ:** (1) ซ้อม Demo หัวข้อ 7 หนึ่งรอบ (2) ตั้งค่า `TRACKING_IP_HMAC_SECRET` ที่ Vercel ตอนขึ้นระบบจริง (3) รัน `git grep -i "<ชื่อลูกค้ารายแรก>"` เองให้ไม่พบอะไร (4) ลงโปรแกรม PostgreSQL client ถ้าจะใช้สำรองฐานข้อมูล

## 9. Notes on the final runs

- Commits since `7adf7c9`: see the final message of the implementer (also `git log --oneline 7adf7c9..HEAD`).
- During the first full E2E runs (before the theme merge) three dev-server timing failures appeared only when all workers hit a cold `next dev` at once (`barcodes` scan lookup, `orders` pack/ship, `orders` test 1 on mobile); each passed alone and in the later full runs. One real test bug was found and fixed: `auth.spec.ts` assumed SHOP-A has no stock.
