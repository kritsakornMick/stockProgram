# Phase 1 — Auth, roles, users, warehouses, products, QR labels, import

## Role and ground rules
You are a senior full-stack engineer continuing a warehouse fulfillment system. The owner is a Thai beginner: explain in simple Thai, write code/docs in English, UI in Thai.

Before doing anything:
1. Read `CLAUDE.md`, `PLAN.md`, **`docs/STANDARDS.md`**, `docs/phase-0-report.md` and any `docs/phase-0-review.md`.
2. Check the repo state (`git log --oneline -20`, `git status`) and run `npm run check`. If Phase 0 is not green, stop and report.
3. Make a task list from this prompt. Work in order. Commit after each task. Work autonomously until DoD; stop only for **Stop and ask** items.

## Goal
People can log in with the right role. Admins (with MFA) manage users, customers (merchants), warehouses and locations. Staff manage products (with optional lot/expiry tracking), print QR labels and bulk-import products. Customers can log in and see only their own products. Every change to master data is audited.

## Owner decisions assumed (state these in the report)
- Lots/expiry: **supported but optional per product** (`track_lots`, `track_expiry`, default off).
- Multiple warehouses: **supported** from the start.
- Self sign-up is **disabled**. Admins create all accounts.
- Admins **must** use TOTP MFA. Staff and customers may optionally enroll.

---

## A. Database (one migration per numbered group; apply, regenerate types, run advisors after each)

### A1. Roles, customers, profiles
- `create type public.app_role as enum ('admin','staff','customer');`
- `public.customers`: `id uuid pk default gen_random_uuid()`, `code text not null unique check (code ~ '^[A-Z0-9-]{2,20}$')`, `name text not null check (char_length(name) between 1 and 200)`, `contact_name text`, `phone text`, `email text`, `address text`, `is_active boolean not null default true`, `created_at`, `updated_at`.
- `public.profiles`: `id uuid pk references auth.users(id) on delete restrict`, `role app_role not null`, `customer_id uuid references customers(id)`, `full_name text not null default ''`, `is_active boolean not null default true`, `must_change_password boolean not null default true`, `created_at`, `updated_at`, `constraint customer_link check ((role = 'customer') = (customer_id is not null))`.
- Trigger `after insert on auth.users` (`security definer`, `set search_path = ''`): if `new.raw_app_meta_data` has `role` (and `customer_id` when the role is customer), insert the profile with `full_name` from `raw_app_meta_data->>'full_name'`. **Otherwise insert nothing**: a user without a profile has zero access. Never read `raw_user_meta_data`, because users can edit it themselves.
- Helpers in `private` exactly as STANDARDS §5.5 (`current_app_role`, `is_staff`, `is_admin` with aal2, `current_customer_id`).
- `public.app_settings`: `key text pk`, `value jsonb not null`, `updated_by uuid`, `updated_at`. Seed `adjust_admin_threshold = 10`.
- Generic `updated_at` trigger function `private.touch_updated_at()`.

### A2. Audit log
- `public.audit_log`: `id bigint generated always as identity pk`, `table_name text not null`, `record_id text not null`, `action text not null check (action in ('INSERT','UPDATE','DELETE','EXPORT'))`, `actor_id uuid`, `old_data jsonb`, `new_data jsonb`, `created_at`. Indexes on `(table_name, record_id)`, `(actor_id, created_at)`, `(created_at)`.
- `private.audit_row()` trigger (`security definer`, `set search_path = ''`): writes `auth.uid()`, the old/new row as jsonb, and skips UPDATEs where nothing but `updated_at` changed.
- Attach to: `customers`, `profiles`, `warehouses`, `locations`, `products`, `lots`, `app_settings`.
- Immutability trigger (`IMMUTABLE_RECORD`) on `audit_log`.
- `public.log_export(p_report text, p_params jsonb)`: `security definer`, staff or customer only, inserts an `EXPORT` row (`record_id = p_report`). Used by every export from Phase 2 onward.

### A3. Warehouses and locations
- `create type public.location_kind as enum ('storage','receiving','damaged','shipping');`
- `public.warehouses`: `id`, `code text unique check (code ~ '^[A-Z0-9-]{2,20}$')`, `name`, `address`, `is_active`, timestamps.
- `public.locations`: `id`, `warehouse_id fk`, `code text not null check (code ~ '^[A-Z0-9-]{1,30}$')`, `kind location_kind not null default 'storage'`, `qr_code text not null unique`, `is_active`, timestamps, `unique (warehouse_id, code)`.
- Trigger: after a warehouse is inserted, create its `RECEIVING` (kind receiving) and `DAMAGED` (kind damaged) locations automatically.
- Constraint: a warehouse can have exactly one active `receiving` location and one active `damaged` location (partial unique indexes).

### A4. Products and lots
- `public.products`: `id`, `customer_id fk not null`, `sku text not null check (char_length(sku) between 1 and 64)`, `name text not null check (char_length(name) between 1 and 300)`, `description text`, `unit text not null default 'ชิ้น'`, `barcode text` (optional EAN/UPC, **not unique**: two merchants can sell the same item), `qr_code text not null unique`, `reorder_point integer not null default 0 check (reorder_point >= 0)`, `track_lots boolean not null default false`, `track_expiry boolean not null default false`, `is_active`, timestamps, `unique (customer_id, sku)`, `check (not track_expiry or track_lots)`. Indexes: `customer_id`, `barcode`, trigram or `lower(name)` index for search.
- `public.lots`: `id`, `product_id fk`, `lot_no text not null check (char_length(lot_no) between 1 and 64)`, `expiry_date date`, `created_at`, `unique (product_id, lot_no)`.
- **QR codes:** `private.gen_code(prefix text)` returns `prefix || '-' || 8 random Crockford base32 chars` (alphabet `0123456789ABCDEFGHJKMNPQRSTVWXYZ`, built from `extensions.gen_random_bytes`). A `before insert` trigger fills `qr_code` when null, looping until the value is unused (the unique constraint is the final guard). Products use prefix `P`, locations `L`. `qr_code` can never be updated (trigger raises `IMMUTABLE_RECORD` on change).

### A4b. Serial numbers (owner decision 2026-10-07: track a serial for every unit)
- `products.track_serial boolean not null`. Its default comes from `app_settings.serial_default_new_products` (seed `true`), applied by a `before insert` trigger when the value is not supplied. It stays a per-product toggle so the owner can switch it off for specific products. It can only be changed while the product has **no stock and no serial history** (`SERIAL_MODE_LOCKED`).
- `create type public.serial_status as enum ('in_stock','picked','shipped','damaged','lost');`
- `public.serials`: `id uuid pk`, `product_id fk not null`, `serial_no text not null check (char_length(serial_no) between 1 and 100)`, `source text not null check (source in ('manufacturer','generated'))`, `lot_id uuid null fk`, `location_id uuid null fk` (current location; null when shipped/lost), `status serial_status not null`, `order_id uuid null` (FK added in Phase 4), `created_at`, `updated_at`, `unique (product_id, serial_no)`. Generated serials use `private.gen_code('S')` (globally unique `S-XXXXXXXX`); a unique partial index on `serial_no where source = 'generated'`. Indexes: `(product_id, status, location_id)`, `serial_no`.
- `public.serial_events`: `id bigint identity pk`, `serial_id fk`, `event text not null` (`received`, `moved`, `picked`, `unpicked`, `shipped`, `returned`, `damaged`, `lost`, `found`, `counted`), `from_location_id`, `to_location_id`, `movement_id bigint null`, `order_id uuid null`, `actor_id uuid not null`, `created_at`. **Immutable.** Index `(serial_id, created_at)`.
- RLS: staff select both. Customer select serials/events of their own products. **No client writes**: serials change only through the stock RPCs (Phase 2+).
- Add `track_serial` to the product form (with a Thai explanation: "ต้องสแกนเลขประจำเครื่องทุกชิ้นตอนรับเข้าและตอนหยิบ"), to the import template (column `track_serial`, default from the setting), and to the settings page (`serial_default_new_products`).
- `parseScan`: add `S-` → `{ kind: 'serial', code }`. Arbitrary manufacturer serials stay `{ kind: 'barcode' | 'unknown', value }` and are resolved by context in later phases.
- Labels: add a **unit serial label** preset (smallest roll, 40×25 mm: QR of the serial + the serial text + SKU) used when generated serials are printed (Phase 2).
- DB tests: the default comes from the setting; `SERIAL_MODE_LOCKED`; uniqueness per product; generated uniqueness globally; RLS matrix for `serials`/`serial_events`; `serial_events` immutable.

### A5. RLS matrix (no delete policies anywhere; anon has no access to anything)

| table | customer | staff | admin (aal2) |
|---|---|---|---|
| customers | select own row | select | select, insert, update |
| profiles | select own row | select all | select all (writes via server action with admin client) |
| app_settings | — | select | select, update |
| audit_log | — | — | select |
| warehouses | select active | select | select, insert, update |
| locations | — | select | select, insert, update |
| products | select where `customer_id = current_customer_id()` | select, insert, update | select, insert, update |
| lots | select where the product is theirs | select, insert | select, insert, update |

Admin with **aal1** gets staff-level access only (so an admin who has not verified MFA cannot do admin writes).

### A6. Product import RPC
`public.import_products(p_customer_id uuid, p_rows jsonb, p_update_existing boolean, p_idempotency_key uuid) returns jsonb`:
- `security definer`, staff only, customer must exist and be active.
- `p_rows` is an array of `{sku, name, description?, unit?, barcode?, reorder_point?, track_lots?, track_expiry?}`, max 5000 rows.
- Validates every row in SQL as well (the same rules as the table constraints). Duplicate SKUs inside the payload → `DUPLICATE_SKU_IN_FILE` with the SKUs in `detail`. An existing SKU when `p_update_existing = false` → `SKU_EXISTS` with the SKUs.
- All-or-nothing. Returns `{inserted, updated}`. Uses idempotency.

---

## B. App

### B0. Design system (do this first)
- Read `docs/DESIGN.md` completely. Implement its tokens in `globals.css` (mapped to shadcn tokens), fonts (IBM Plex Sans Thai + IBM Plex Mono), `src/lib/status.ts`, and the shared components: `KpiCard`, `StatusBadge`, `DataTable` (with the mobile stacked-card mode), `EmptyState`, `PageHeader`, `ScanLayout` (the scan screen frame from DESIGN §5.2 with the result band), and the staff shell (charcoal sidebar + white top bar + mobile bottom nav) and the portal shell.
- Build `/dev/design` (DESIGN §9) and screenshot it at desktop and mobile.
- Every page in this phase uses these components. No one-off styling.

### B1. Auth flows
- `/login`: email + password, Thai errors. Never reveal whether the email exists ("อีเมลหรือรหัสผ่านไม่ถูกต้อง").
- After login, route by role: admin/staff → `/dashboard` (placeholder page for now), customer → `/portal`. No profile or inactive → sign out + "บัญชีนี้ไม่มีสิทธิ์เข้าใช้งาน".
- `must_change_password` → force `/account/password` (new password ≥ 10 chars, confirm field, cannot equal the old one). On success set the flag false through a server action that uses the admin client **after** verifying the caller's identity.
- **MFA:** an admin without a verified TOTP factor → `/mfa/enroll` (show the QR + secret from `mfa.enroll`, then verify a 6-digit code). An admin with aal1 → `/mfa/verify`. Use the installed supabase-js MFA API (check the docs).
- `src/lib/auth.ts`: `requireUser()`, `requireRole(roles, { mfa?: boolean })`. These are used by every layout and server action. `(staff)` layout requires admin|staff. Admin-only pages and actions require `{ mfa: true }`.
- Sign out button in the header.

### B2. Admin: users (`/admin/users`)
- List: name, email, role, customer, active, MFA enrolled, last sign-in.
- Create: email, full name, role, customer (required iff role = customer). The server generates a strong 16-char temporary password, calls `auth.admin.createUser({ email, password, email_confirm: true, app_metadata: { role, customer_id, full_name } })`, and shows the password **once** with a copy button and the Thai note "ส่งให้ผู้ใช้ทางช่องทางที่ปลอดภัย ระบบจะไม่แสดงอีก". Never log it.
- Edit name/role/customer (updates the profile and `app_metadata`). Deactivate (profile `is_active=false` + ban the auth user so sessions die) and reactivate. Reset password (new temp password shown once, `must_change_password = true`).
- Guards: an admin cannot deactivate or demote themselves, and the system must always keep at least one active admin (`LAST_ADMIN` error).
- All of this runs in server actions that call `requireRole(['admin'], { mfa: true })` **before** touching the admin client.

### B3. Admin: customers, warehouses, locations, settings
- CRUD (no delete, only deactivate) for customers and warehouses.
- Locations per warehouse: list, add one, **bulk add a range** (e.g. zone `A`, rows 1–10, levels 1–5 → `A-01-01 … A-10-05`, preview the count before creating, max 2000), deactivate.
- Settings page: `adjust_admin_threshold`.

### B4. Products (staff)
- `/products`: search (sku, name, barcode, qr_code), filter by customer and active, keyset pagination.
- Create/edit form (zod schemas shared between client and server). `customer_id` cannot be changed after creation (DB trigger raises `CUSTOMER_LOCKED`. Moving products between merchants corrupts history).
- Detail page `/products/[id]`: info, QR preview, lots list (if `track_lots`), "พิมพ์ฉลาก".
- **Import** `/products/import`: choose a customer → upload `.xlsx` or `.csv` (≤ 5 MB, ≤ 5000 rows) → parse on the server: `.xlsx` with exceljs, `.csv` with papaparse. **CSV encoding:** strip the UTF-8 BOM. If the bytes are not valid UTF-8, decode as `windows-874` (Thai Excel default) → preview table with per-row Thai errors (zod) → "นำเข้า" (disabled if any errors) → `import_products`. Offer a downloadable template `.xlsx` with Thai headers and an example row.

### B5. QR labels
- `src/lib/qr.ts`: `parseScan(raw: string)` trims, strips control characters and uppercases, then returns `{ kind: 'product' | 'location' | 'order', code }` for `^(P|L|O)-[0-9A-HJKMNP-TV-Z]{8}$`, `{ kind: 'barcode', value }` for 8–14 digits, else `{ kind: 'unknown' }`. Exhaustive unit tests (whitespace, lowercase, scanner suffix `\r\n`, wrong length, forbidden letters I/L/O/U in the body).
- `/labels/products?ids=…&copies=…` and `/labels/locations?warehouse=…`: render QR SVGs server-side with the `qrcode` package (error correction M, margin 1). Presets: **50×30 mm**, **40×25 mm** label rolls (one label per page, `@page { size: …; margin: 0 }`) and **A4 sheet** (3×8 grid). A product label shows: QR, SKU (bold), name (max 2 lines, ellipsis), customer code. A location label shows: QR, large location code, warehouse code. Hide the app chrome when printing.

### B6. Customer portal placeholder
- `/portal`: Thai welcome + a read-only table of **their** products (proves RLS). Full portal comes in Phase 5.

---

## C. Seed and tests
- `npm run seed:dev` (guarded, idempotent: re-running does not duplicate): customers `SHOP-A`, `SHOP-B`; warehouse `WH1` with locations `A-01-01…A-02-03`; 5 products per shop (one with `track_lots`, one with `track_expiry`); users `admin`, `staff`, `customer-a`, `customer-b` with random passwords written **only** to `.env.test.local` (never printed). For the admin: enroll TOTP through the API, verify it, and store the TOTP secret in `.env.test.local` so E2E can generate codes (use the `otpauth` package).
- **DB tests** (`supabase/tests/100_*.test.sql` …): the full RLS matrix A5 for every role, including admin aal1 vs aal2. Profile trigger behavior (with/without app_metadata, `customer_link` check). Helpers return null/false for inactive users. Audit rows written for insert/update and skipped for no-op updates. `audit_log` is immutable. QR format/uniqueness/immutability. `CUSTOMER_LOCKED`. Auto-created receiving/damaged locations. `import_products`: success, `DUPLICATE_SKU_IN_FILE`, `SKU_EXISTS`, update mode, `FORBIDDEN` for customer, idempotent replay, and 5001 rows rejected.
- **Unit:** `parseScan`, zod schemas, CSV decoding (UTF-8, UTF-8 BOM, windows-874 fixture), temp password generator (length, charset).
- **E2E:** admin login + TOTP → create customer → create product → open its label page (QR svg visible). Staff cannot open `/admin/users` (redirected). Customer A sees only SHOP-A products on `/portal` and gets redirected away from `/products`. Import a fixture xlsx with one bad row → error shown → fix file → import succeeds. Deactivated user cannot log in. Run at desktop and mobile.

---

## Stop and ask the owner (Thai, click-by-click)
1. Supabase dashboard → Authentication → Sign In / Providers → **turn off "Allow new users to sign up"**. Password settings → minimum length **10**. Confirm **TOTP MFA** is enabled. URL Configuration → Site URL `http://localhost:3000`.
2. Create their own first admin: dashboard → Authentication → Users → Add user (their real email + a strong password from their password manager, "Auto Confirm"). Then run `npm run bootstrap:admin -- <email>`, a script you write that promotes that existing user to admin (inserts the profile and sets app_metadata; guarded; refuses if any admin already exists). Then they log in and enroll MFA on their phone (Google Authenticator / Microsoft Authenticator).

## Phase-specific acceptance
- A customer user calling the Supabase REST API directly with their own JWT cannot read SHOP-B rows or write anything (prove it in DB tests).
- An admin with aal1 cannot create users (server action returns FORBIDDEN, and the UI redirects to `/mfa/verify`).
- No page imports `lib/supabase/admin.ts` from a client component (the build would fail because of `server-only`; verify).
