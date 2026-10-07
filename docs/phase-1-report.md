# Phase 1 report: auth, roles, users, warehouses, products, QR labels, import

## 1. ⚠️ Needs owner action / decisions

**Owner steps (click by click, in Thai) are in section 8.** Summary:

1. Supabase dashboard: turn off sign-ups, minimum password length 10, confirm TOTP MFA is on, Site URL `http://localhost:3000`.
2. Create your own admin user in the dashboard (Auto Confirm), run `npm run bootstrap:admin -- <email>`, log in, enrol MFA on your phone.
3. **Approve (or reject) the recreated logo mark** in `public/brand/mark.svg` next to `assets/brand/logo-original.png` (it is an isometric "Π" mark traced by hand; if you reject it, the cropped raster is the fallback per DESIGN §0). Screenshots of it in use are in `docs/screenshots/phase-1/`.
4. Decisions I assumed (change them if wrong): lots/expiry optional per product with a per-customer default; serial default per customer (new products on, `BRAND-DEMO` off); several warehouses supported; self sign-up disabled; admins must use TOTP, staff and customers may enrol.
5. Still open from Phase 0: create a private GitHub repo (nothing has been pushed).
6. Supabase advisor note (dashboard setting): "Leaked password protection" is disabled. It is a Pro-plan feature; enable it when the project moves to Pro (Phase 7).
7. **I could not run the "client name not in tracked files" check** (it needs the name from `docs/private/`, which I was told never to read). Please run it yourself: `git grep -i "<name>"` must print nothing.

## 2. What was built

- **Task 0 (Phase 0 review):** MINOR-1 conditional `rls_auto_enable` revoke (owner-approved in-place edit of the applied migration `20261007111509`; the conditional version was verified on dev), MINOR-2 proxy matcher regex + unit test, MINOR-3 comments for `partialPrefetching` and the Tailwind turbopack rule (the rule is needed: the build fails without it). Pending docs committed.
- **Database** (`supabase/migrations/20261007130001…130011`): roles/customers/profiles/app_settings and `private` helpers; audit log + `audit_row` + `log_export`; warehouses/locations (auto RECEIVING/DAMAGED, QR codes `L-…`); products/lots/`product_uoms` (QR `P-…`, `CUSTOMER_LOCKED`); per-customer defaults trigger; serials/serial_events (+`SERIAL_MODE_LOCKED`); `import_products` RPC; merged select policies; profile trigger on app_metadata update; `LAST_ADMIN` guard. RLS is on every table, no delete policies, anon has no grants.
- **DB tests** (`supabase/tests/100…150_*.test.sql`): RLS matrix for every table and role (anon, customer A/B, staff, admin aal1/aal2, inactive, no profile), triggers, audit, QR, defaults, import (all error codes, replay, 5000 ok / 5001 rejected).
- **App:** design system (`src/components/*`, `src/lib/status.ts`, tokens in `globals.css`, `/dev/design`), staff/portal shells, auth (`src/lib/access.ts` pure rules, `src/lib/auth.ts`, login, `/mfa/enroll`, `/mfa/verify`, `/account/password`), admin users/customers/warehouses+locations/settings, products (list with keyset pagination, create/edit, detail, lots, pack sizes), import (`/products/import`, `/api/products/import/{preview,commit}`, `/api/products/template`), labels (`/labels/products`, `/labels/locations`, presets 50×30, 40×25, A4 3×8, `UnitSerialLabel`), customer portal (`/portal`).
- **Scripts:** `seed:dev` (idempotent; users, TOTP secret in `.env.test.local`), `bootstrap:admin`.
- **Tests:** 120 unit tests, 7 DB test files, 48 E2E tests (desktop + mobile).

## 3. Verification

| Check | Result |
|---|---|
| `npm run lint` | 0 errors, 0 warnings |
| `npm run typecheck` | 0 errors |
| `npm run test` | 12 files, 120 passed |
| `npm run test:db` | 7 files passed, 0 failed (includes a 5000-row import under 6 s) |
| `npm run test:conc` | n/a (no stock code yet; exits 0) |
| `npm run build` | succeeds |
| `npm run check` | exit 0 |
| `npm run test:e2e` | 48 passed (24 per project) |
| Security advisors (dev) | 0 errors. 2 WARN: `import_products` and `log_export` are `security definer` RPCs callable by `authenticated` **on purpose**; both check the caller first and are covered by tests (FORBIDDEN for customers, anon, inactive, no-profile). 1 WARN: leaked password protection (owner step above). INFO: `idempotency_keys` has no policies (intended) |
| Performance advisors (dev) | after fixing "multiple permissive policies" (migration 8): only INFO "unused index" for 6 indexes. They are new, there is no traffic yet; the trigram/barcode/serial indexes are needed for search at scale |
| Secret scan | only placeholders and docs; no real secret value found in tracked files |
| Browser check | every page screenshotted at 1280 px and Pixel 7 width in `docs/screenshots/phase-1/` |
| `bootstrap:admin` | verified: refuses when an admin exists; promotes an existing user when none exists |
| MFA enrolment | verified end to end by E2E (QR, secret, wrong code, right code, aal2) |

## 4. Deviations from the prompt and why

- **Extra migrations** beyond groups A1–A6: `…08` merge staff/customer SELECT policies (performance advisor 0006); `…09` and the `nullif(true,true)` column defaults make `qr_code`/`track_*` optional in the generated insert types while the triggers still fill them; `…10` runs the profile trigger on `raw_app_meta_data` updates too, because Supabase Auth's `createUser` inserts the user first and writes app_metadata afterwards (the after-insert trigger alone created no profile); `…11` enforces `LAST_ADMIN` in the database; `LOCATION_PROTECTED` trigger so "exactly one active receiving/damaged location" cannot be sidestepped. New error codes: `LOCATION_PROTECTED`, `CUSTOMER_INACTIVE`, `LAST_ADMIN` and some UI-only codes.
- **Types** were regenerated once after the DB groups, not after every migration (the MCP tool returns the whole file each time). Advisors ran after the groups and after the fix migration.
- **`authorizeAction()`** is the server-action counterpart of `requireRole()`: a refusal returns `FORBIDDEN` instead of redirecting (the prompt asks for exactly that behaviour).
- **Admins need MFA (aal2) on every page**, not only admin-only pages, otherwise an admin at aal1 would sit in the staff area.
- **Import uses route handlers**, not server actions (file upload; server-action bodies are limited to 1 MB). The file is parsed and validated again on commit; the browser's preview is never trusted.
- **`ActionForm`** replaces `<form action>`: React 19 clears all fields after an action finishes, which wiped what users typed whenever the server returned a validation error (found by an E2E test). Submit buttons are disabled until hydration, because a click before it submitted the password form as a GET with the password in the URL (found by E2E; forms are now `method="post"` too).
- **`HardRedirect`** (full page load) after login, password change and MFA: the Next.js client router cache replayed an old redirect (back to the password page).
- **Pack sizes** are managed on the product edit page, not inside the create form; the create form has them one step later.
- **Phase 0 smoke test changed:** `/` now redirects by role (home page text is gone); the DB check moved to `GET /api/health`.
- **Native `<select>`/checkbox** instead of the shadcn Base UI ones (simpler with FormData and phones). shadcn `dialog` and `skeleton` were added and restyled to DESIGN.
- **Seed users** use `@seed.example.com`; E2E signs in once and reuses saved sessions (`tests/e2e/.auth/`, ignored). E2E records are named `E2E-…` and removed by global teardown.
- **Not built (time box / later phases):** collapsible sidebar, warehouse selector, global search and bell in the top bar, `loading.tsx` per route (Suspense skeletons are used instead). Locations of one warehouse are listed 500 at a time (no pager yet).

## 5. Known limitations

- Audit rows for user-management changes made through the secret-key client (create/ban/reset) have `actor_id` null: the database cannot see which admin acted. See proposed additions.
- Optional MFA for staff/customers is enforced at login only (a user who skips `/mfa/verify` and has a password session is not stopped on every page; admins are).
- Deactivating a customer (merchant) does not block its portal users; deactivating the user does.
- `SERIAL_MODE_LOCKED` checks serial history only; Phase 2 must add "has stock" when `stock_levels` exists.
- Dev-mode `next dev` logs "validate instant UI … NEXT_REDIRECT" notes for pages that redirect; harmless.
- With Cache Components, Next keeps previously visited pages hidden in the DOM, so E2E selectors must target visible elements.
- Rate limiting of wrong passwords is Supabase Auth's built-in limit (FR-02); no app-level counter.
- `scripts/lib/db.ts` TLS and `npm audit` notes from Phase 0 still apply.

## 6. Proposed additions (not built)

- `log_admin_action` RPC so user-management actions carry the acting admin in `audit_log`.
- Per-request MFA enforcement for staff/customers who enrolled.
- Pager for locations; warehouse selector once there are several.
- CI workflow running `npm run check` and the E2E suite.

## 7. สรุปภาษาไทย

- เฟส 1 เสร็จแล้ว: ล็อกอินได้ 3 บทบาท (แอดมิน/พนักงาน/ลูกค้า) แอดมินต้องยืนยันตัวตนสองขั้นตอนด้วยแอปในมือถือ
- แอดมินสร้างผู้ใช้ เจ้าของสินค้า คลัง และตำแหน่งได้ (สร้างเป็นช่วงได้ เช่น A-01-01 ถึง A-10-05) ผู้ใช้ใหม่ต้องเปลี่ยนรหัสผ่านก่อนใช้งาน
- พนักงานเพิ่ม/แก้/ค้นหาสินค้า ใส่ล็อตและวันหมดอายุ (BBD) ขนาดบรรจุ (ลัง = N ชิ้น) และนำเข้าจาก Excel/CSV ได้ ถ้าไฟล์มีแถวผิดแม้แถวเดียวจะไม่นำเข้าเลย
- พิมพ์ฉลาก QR ของสินค้าและตำแหน่งได้ 3 ขนาด (ม้วน 50×30, 40×25 และแผ่น A4)
- ลูกค้าเห็นเฉพาะสินค้าของตัวเอง ทดสอบแล้วทั้งในฐานข้อมูลและในเบราว์เซอร์
- ทุกการแก้ไขข้อมูลหลักถูกบันทึกใน audit log
- ผลตรวจ: lint, typecheck, unit 120, ฐานข้อมูล 7 ไฟล์, E2E 48 รายการ และ build ผ่านหมด
- สิ่งที่คุณต้องทำ: ทำตามหัวข้อ 8 (ตั้งค่า Supabase, สร้างแอดมินคนแรก, ตั้งค่า MFA), ดูโลโก้ใหม่ว่าอนุมัติไหม และรัน `git grep` หาชื่อลูกค้ารายแรกด้วยตัวเอง (ผมห้ามเปิดไฟล์ลับ)

## 8. ขั้นตอนสำหรับเจ้าของโปรเจกต์ (ทำทีละข้อ)

**A. ตั้งค่า Supabase (โปรเจกต์ dev)**
1. เปิด https://supabase.com/dashboard แล้วเข้าโปรเจกต์ dev ด้วยบัญชี watc2548@gmail.com
2. เมนูซ้าย **Authentication** → **Sign In / Providers** → ปิดสวิตช์ **Allow new users to sign up** → กด **Save**
3. ในหน้าเดียวกัน ส่วน Email → ตั้ง **Minimum password length = 10** → **Save**
4. เมนู **Authentication** → **Multi-Factor** (หรือ Sign In / Providers → Multi-Factor) → ตรวจว่า **TOTP** เปิดอยู่ (Enrollment และ Verification เป็น Enabled)
5. เมนู **Authentication** → **URL Configuration** → ช่อง **Site URL** ใส่ `http://localhost:3000` → **Save**

**B. สร้างแอดมินคนแรก**
1. **Authentication** → **Users** → **Add user** → **Create new user**
2. กรอกอีเมลจริงของคุณ และรหัสผ่านที่แข็งแรงจากโปรแกรมจัดการรหัสผ่าน ติ๊ก **Auto Confirm User** → **Create user**
3. เปิดเทอร์มินัลในโฟลเดอร์โปรเจกต์ แล้วรัน `npm run bootstrap:admin -- อีเมลของคุณ` (ถ้าขึ้น Done แปลว่าสำเร็จ)
4. รัน `npm run dev` เปิด http://localhost:3000/login แล้วล็อกอิน
5. ระบบพาไปหน้าตั้งค่ายืนยันตัวตนสองขั้นตอน: ติดตั้ง Google Authenticator หรือ Microsoft Authenticator ในมือถือ กด **เริ่มตั้งค่า** สแกน QR กรอกรหัส 6 หลัก กด **ยืนยันและเข้าใช้งาน**
6. ไปที่เมนู **ผู้ใช้** เพื่อสร้างบัญชีพนักงานและลูกค้า (รหัสผ่านชั่วคราวจะแสดงครั้งเดียว ให้คัดลอกส่งให้ผู้ใช้)

**C. ข้อมูลตัวอย่างสำหรับ demo** (ไม่บังคับ): รัน `npm run seed:dev` จะได้ร้าน SHOP-A, SHOP-B, แบรนด์ตัวอย่าง BRAND-DEMO (สินค้า 12 รายการ) และคลัง WH1 รหัสผ่านของผู้ใช้ทดสอบอยู่ในไฟล์ `.env.test.local` (ไม่ต้องแชร์ที่ไหน)
