# Portability: moving from Supabase to plain PostgreSQL on a Thai VPS

Written in Phase 4 (Task 0). Owner decision: the system may later move to **plain PostgreSQL on a Thai VPS**, with a partial rewrite if needed. This file says exactly what would have to change, how, how long it takes, and how to cut over. It also says what to do now so the move stays cheap.

Thai summary is at the end of the file.

## 1. The short version

- **The business logic does not move.** All stock, order, cost and report rules are SQL functions (`supabase/migrations/*.sql`, 68 public functions plus the `private` helpers). They use plain PostgreSQL 17 features: plpgsql, RLS, triggers, `pg_trgm`, `pgcrypto`, a publication. They run on any PostgreSQL 17 once a small shim exists (section 3.1).
- **What is Supabase-specific is a thin layer:** the `auth` schema and GoTrue (sign-in, sessions, TOTP), the three database roles, PostgREST (the `supabase.from(...)` and `.rpc(...)` calls), and Realtime.
- **Rough size:** about 20 to 30 working days for one engineer who knows the code, mostly auth (5 to 8) and the data-access layer (4 to 6). See section 5.
- **Nothing here is needed for the 20 Oct 2026 demo.** It is insurance: the free tier holds 500 MB (the meter on `/admin/settings` warns from 70%), and Thai data residency may matter later (PDPA).

## 2. Every Supabase-specific touchpoint

### 2.1 Database layer (SQL)

| Touchpoint | Where | What it is | Replacement |
|---|---|---|---|
| `auth.uid()` and `auth.jwt()` | 36 migration files in `supabase/migrations/` (for example `20261007130001_roles_customers_profiles.sql`, `20261008090003_stock_core.sql`), `private.is_admin()` reads `auth.jwt() ->> 'aal'` | Who is calling, and whether the session passed the second step | A shim in a schema named `auth` that reads per-request settings (section 3.1). The migrations run unchanged |
| `auth.users` | FK from `public.profiles.id`; trigger `private.handle_new_user`; `tests.create_user` in `supabase/tests/_helpers.sql` | The user table, owned by GoTrue | Keep a table with the same name and key, filled by the new auth library (section 3.2). User ids must stay the same: `profiles`, `audit_log`, `stock_movements.actor_id` and others point at them |
| Roles `anon`, `authenticated`, `service_role` | `grant`/`revoke` lines in nearly every migration; `set local role authenticated` in `supabase/tests/_helpers.sql` | Supabase maps a JWT to one of these roles | Create the same three roles on the VPS (section 3.3). The grants and policies keep working |
| The `extensions` schema | `extensions.digest(...)` in `private.idem_begin`, `extensions.gen_random_bytes(...)`, `pg_trgm` indexes (`20261007130004_products_lots_uoms.sql`) | Supabase installs extensions here | `create schema extensions; create extension pgcrypto with schema extensions; create extension pg_trgm with schema extensions;` |
| `supabase_realtime` publication | `20261008100002_realtime_notifications.sql` (stock_levels, receipts, issues, notifications), and Phase 4 adds `orders` | Feeds Supabase Realtime | Not needed on plain PostgreSQL. Replaced by triggers with `pg_notify` (section 3.5) |
| `rls_auto_enable()` event trigger | `20261007111509_lock_down_rls_auto_enable.sql` | A Supabase platform helper | Drop it. Keep the rule "RLS on every table" in review and in a CI check (section 3.7) |
| Dashboard advisors | STANDARDS §5.2 (`get_advisors`) | The Supabase linter | Replace with the SQL checks in section 3.7 |

### 2.2 Application layer (TypeScript)

| Touchpoint | Where | What it is | Replacement |
|---|---|---|---|
| Browser, server and admin clients | `src/lib/supabase/client.ts`, `server.ts`, `admin.ts`, `proxy.ts`, `src/proxy.ts` | `@supabase/ssr` and `supabase-js`, cookie sessions, token refresh | A small `src/lib/db/*` module (pg or Drizzle) and the auth library (3.2) |
| Table reads | 90 `.from("...")` calls in `src/features/*/queries.ts`, `actions.ts`, `src/app/**`, `src/app/api/**` | PostgREST queries (filters, joins, paging) | Drizzle queries, or SQL in functions. Run as the user: `set local role authenticated` so RLS still applies |
| RPC calls | 69 call sites, all through `src/lib/supabase/rpc.ts` | `client.rpc(name, args)` | One function with the same signature: `select * from public.<name>(p_a => $1, ...)` in the request transaction (3.4) |
| Generated types | `src/types/database.ts`, `scripts/db-types.ts` | Supabase type generator | Drizzle introspection or `pg-to-ts`; the RPC wrapper types come from there |
| Error mapping | `src/lib/errors.ts` (`toActionError`) | Reads `message`, `details`, `code` of a PostgREST error | `pg` errors carry `message`, `detail`, `code`: a 5-line adapter. The error codes themselves are plain `raise exception` messages and stay |
| Sign-in, sign-out, password change | `src/features/auth/actions.ts`, `src/features/auth/components/*` | `supabase.auth.signInWithPassword`, `updateUser`, `signOut` | Better Auth or Auth.js (3.2) |
| Identity checks | `src/lib/auth.ts` (`getClaims`), `src/lib/access.ts` | Verified claims from the JWT | `auth.api.getSession()` of the new library, building the same `CurrentUser` |
| MFA (TOTP) | `src/features/auth/components/mfa-enroll.tsx`, `mfa-verify.tsx`, `src/app/(auth)/mfa/*`, `src/lib/auth.ts` (`hasVerifiedTotpFactor`) | `supabase.auth.mfa.enroll / challengeAndVerify / listFactors` | Better Auth `twoFactor` plugin, or `otpauth` (already a dependency) with our own table |
| User administration | `src/features/users/actions.ts`, `src/features/users/queries.ts`, `scripts/bootstrap-admin.ts`, `scripts/seed-dev.ts` | `auth.admin.createUser / updateUserById` (ban, metadata, password) | Direct inserts and updates on the user tables through the new library's admin API |
| Realtime | `src/lib/realtime/use-live-query.ts` (the only place), plus `src/features/notifications/*` | `supabase.channel(...).on("postgres_changes", ...)` | `LISTEN/NOTIFY` and server-sent events (3.5). `useLiveQuery` keeps its signature |
| Environment | `src/lib/env.ts`, `.env.example`: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `SUPABASE_DB_URL`, `SUPABASE_DEV_PROJECT_REF` | Project URL and keys | `DATABASE_URL` (app role), `DATABASE_ADMIN_URL` (admin jobs), `AUTH_SECRET`. The safety guard `scripts/lib/guard.ts` changes from "project ref" to "database name/host" |

### 2.3 Tooling and tests

| Touchpoint | Where | Replacement |
|---|---|---|
| `supabase db push` | `scripts/db-push.ts`, `scripts/lib/supabase-cli.ts` | Any migration runner that applies the same `supabase/migrations/*.sql` in order (`dbmate`, `graphile-migrate`, or 30 lines of Node with `pg`). Keep the file names |
| SQL tests | `scripts/run-db-tests.ts`, `supabase/tests/*.test.sql`, `_helpers.sql` | Already plain `pg`. Only `tests.create_user` and `tests.login_as` depend on the shim (3.1) |
| Concurrency tests | `tests/concurrency/support.ts` (`staffClient` signs in through Supabase Auth) | Call the RPCs through the new data-access layer with a signed-in test user |
| E2E | `tests/e2e/global-setup.ts`, `helpers.ts`, `realtime-helpers.ts` (admin API to create users) | Same helpers against the new auth admin API |
| MCP/CLI helpers | Supabase MCP in the agent workflow, `npm run db:types` | Not needed at run time |

### 2.4 Not used (so nothing to move)

Supabase Storage (photos go to Cloudflare R2 in Phase 6, which is S3-compatible and independent), Edge Functions, `pg_cron` (not used yet; if a later phase adds it, use a systemd timer or `pg_cron` from the PostgreSQL package), Vault, GraphQL.

## 3. Replacements in detail

### 3.1 The `auth.uid()` / `auth.jwt()` shim

The functions only need to read two per-request settings. Use **the same names Supabase uses**, so no migration changes:

```sql
create schema if not exists auth;

create or replace function auth.uid() returns uuid
language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'
  )::uuid
$$;

create or replace function auth.jwt() returns jsonb
language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')
  )::jsonb
$$;
```

Per request, the application opens a transaction and runs, with bind parameters (never string concatenation):

```sql
begin;
select set_config('request.jwt.claims', $1, true);   -- {"sub":"<user uuid>","role":"authenticated","aal":"aal2"}
set local role authenticated;
-- ... the queries or the RPC of this request ...
commit;
```

`aal` must be `aal2` only after the user passed the TOTP step in this session, because `private.is_admin()` requires it. `supabase/tests/_helpers.sql` already uses exactly this mechanism (`tests.login_as`), so the shim is proven by the existing 28 SQL test files. **Acceptance test for the move:** `npm run test:db` passes on the VPS unchanged.

### 3.2 Authentication: Better Auth or Auth.js

Needs: email + password, cookie sessions, forced password change (`profiles.must_change_password`), TOTP for staff and admin, admin-created users with a temporary password, deactivation that blocks sign-in at once, and sign-out of all sessions on deactivation.

- **Better Auth** (preferred): has the `twoFactor` (TOTP) plugin, an admin plugin (create user, ban), and lets us supply our own password hash and verify functions, which is what makes keeping the old hashes possible. Uses a Drizzle or pg adapter.
- **Auth.js** (alternative): Credentials provider with our own `bcrypt` check; TOTP and the admin screens are ours (about 2 more days).

**Migrating users, step by step:**

1. Copy `auth.users` (id, email, `encrypted_password`, `banned_until`, `raw_app_meta_data`) into the new user table, **keeping the same uuid**. `profiles`, `audit_log` and `stock_movements.actor_id` refer to it.
2. **Password hashes:** GoTrue stores bcrypt (`$2a$10$...`). Configure the new library's verify function to accept bcrypt, and re-hash to its own format on the next successful sign-in. Nobody has to reset a password.
3. **TOTP secrets:** they live in `auth.mfa_factors` (`secret`, `status = 'verified'`). Check at migration time whether the secret is stored in clear base32 or encrypted by GoTrue (`GOTRUE_DB_ENCRYPTION_KEY`), then import it into the new library's table (encrypting with the new key). If anything is unclear, fall back to "re-enroll at next sign-in" for the few admins and staff; customers do not use TOTP.
4. **Sessions:** all existing sessions end at cutover. Users sign in once more.
5. `private.handle_new_user` (creates the `profiles` row from `raw_app_meta_data`) becomes a call in the "create user" server action, or stays as a trigger on the new user table.

### 3.3 Roles and grants

```sql
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create role app_user login password '...';          -- what the Next.js server connects as
grant authenticated to app_user;                     -- so it can SET ROLE authenticated
create role app_admin login password '...' bypassrls; -- admin jobs only (user management, public tracking lookup, scripts)
grant service_role to app_admin;
```

All the existing `grant ... to authenticated` and `revoke ... from anon` lines and every RLS policy then apply without change. `app_user` itself has no table privileges: it only becomes `authenticated` inside a request transaction. The "admin client" of `src/lib/supabase/admin.ts` becomes a second pool that connects as `app_admin`, with the same rule as today (every call site has a comment saying why).

### 3.4 Data access: pg or Drizzle instead of PostgREST

- **Create `src/lib/db/`** with: `withUser(user, fn)` (opens the transaction of 3.1 and passes a client), `rpc(name, args)` (same signature as `src/lib/supabase/rpc.ts`; builds `select public.<name>(p_x => $1, ...)` using named notation and bind parameters), and `admin()` (second pool).
- **The 69 RPC call sites need no change** once `src/lib/supabase/rpc.ts` forwards to `src/lib/db/rpc`.
- **The 90 `.from(...)` reads** are the real work: rewrite each as a Drizzle query or a SQL function (a view with `security_invoker = true` is fine too). They are simple selects with filters and paging. Keep them running as `authenticated` so RLS stays the real enforcement.
- Keep **zod parsing, `requireRole`, and the typed result `{ ok, data } | { ok: false, error }`** exactly as they are.
- Types: introspect with Drizzle, replace `src/types/database.ts`.

### 3.5 Realtime: LISTEN/NOTIFY and server-sent events

1. A trigger on `orders`, `stock_levels`, `inbound_receipts`, `outbound_issues`, `notifications` runs `pg_notify('live', json_build_object('table', tg_table_name, 'customer_id', ..., 'product_id', ...)::text)`. The payload carries only ids (the limit is 8000 bytes), never row data.
2. One long-lived server connection does `LISTEN live` (a direct connection, not a transaction-mode pooler) and fans events out.
3. A route handler `GET /api/live?tables=...` authenticates the request, then streams SSE events. **It filters per user:** staff get everything; a customer gets only events whose `customer_id` equals theirs (this replaces Realtime's RLS filtering and is covered by a new test: customer B receives no event for customer A's row).
4. `src/lib/realtime/use-live-query.ts` swaps `supabase.channel(...)` for `EventSource`, keeping the scheduler, the backoff, the focus refetch and the `LiveStatus` values. Every screen keeps working; the data still comes from the server action fetchers, so events are only a nudge to refetch.

### 3.6 Hosting on the VPS

- PostgreSQL 17 from the PostgreSQL apt repository (or Docker with a named volume), on the same VPS or a second private one. Enable `pg_stat_statements`. TLS to the app if it is on another host.
- Next.js: `next build` and `next start` under systemd (or PM2), behind Caddy or nginx with automatic TLS. The app must keep `Cache-Control: no-store` on `/track/*` and the same security headers.
- Backups: `pg_dump` nightly with `npm run db:backup`-style scripts, plus continuous WAL archiving (pgBackRest or wal-g) to an off-site S3-compatible bucket. Test a restore monthly.
- Monitoring: uptime check on `/api/health`, disk space alert at 70%, `pg_database_size` meter (already on `/admin/settings`), log rotation.

### 3.7 Replacing the Supabase security advisors

Add `scripts/check-schema.ts` (and run it in CI and after every migration). It queries `pg_catalog` and fails when: a table in `public` has RLS disabled; a `security definer` function has no `search_path` setting; a view in `public` lacks `security_invoker`; `anon` has any table privilege; a function is executable by `public`. These are the same rules STANDARDS §5 already states.

## 4. Backups and restores today (`npm run db:backup`, `npm run db:restore`)

Added in Phase 4 Task 0 so the exit path is practiced early.

- **`npm run db:backup`** runs `pg_dump --format=custom --schema=public --schema=auth --no-owner --no-acl` against the dev database and writes `backups/fulfillment-<UTC date>-<time>.dump` (the `backups/` folder is gitignored; the file holds real data). It is behind the dev guard (`assertDevEnvironment`), refuses to run if `pg_dump` is older than the server, and never prints the connection string.
- **`npm run db:restore -- <file> --target <postgres://...>`** restores into another database. It **refuses** a target that contains the dev project ref, equals `SUPABASE_DB_URL`, or is any hosted Supabase host. Before `pg_restore` it creates (if missing) the roles `anon`, `authenticated`, `service_role`, `supabase_auth_admin`, the `extensions` schema and `pgcrypto`. `pg_restore` runs in one transaction: it restores everything or nothing.
- **Prerequisite:** the PostgreSQL client tools, version 17 or newer (`pg_dump`, `pg_restore`). On Windows, install PostgreSQL (client tools only is enough) and either put its `bin` folder on `PATH` or set `PG_BIN_DIR`.

**Status of testing (honest):** the argument building, the version check, the refusal rules and the file naming are unit-tested (`tests/unit/pg-tools.test.ts`). The Phase 4 machine has neither the PostgreSQL client tools nor Docker, so **the dump and the restore were not run end to end**. The script stops with a clear message when `pg_dump` is missing (checked). Run the manual test below once on a machine that has the tools.

**Manual restore test (about 15 minutes):**

1. Install PostgreSQL 17 locally (or run `docker run -e POSTGRES_PASSWORD=test -p 54329:5432 postgres:17`).
2. `npm run db:backup`. Expect `Backup written: backups/fulfillment-....dump`.
3. Create an empty database: `createdb -h localhost -p 54329 -U postgres restore_test`.
4. `npm run db:restore -- backups/fulfillment-....dump --target postgresql://postgres:test@localhost:54329/restore_test`.
5. Check: `select count(*) from public.products;` equals the dev count; `select count(*) from auth.users;` too.
6. Check the ledger rule on the copy: the sums of `stock_movements.qty_change` per product, location and lot equal `stock_levels.on_hand` (the query is `tests.assert_ledger_consistent()` in `supabase/tests/_helpers.sql`).
7. Try the guard: re-run step 4 with the dev URL as target. Expect `Refusing to restore`.
8. Drop the test database.

Expected harmless messages on a plain server: warnings about missing Supabase-owned objects. If `pg_restore` reports a real error, nothing is kept (single transaction); read the message and fix the missing role or extension.

## 5. Effort estimate

Assumes one engineer who knows this codebase, a plain PostgreSQL 17 target, and the owner available for decisions. One working day = 6 productive hours.

| Work | Days | Notes |
|---|---|---|
| Shim, roles, extensions, replay all migrations on plain PG, `test:db` green | 1 to 2 | Mostly proven by the existing SQL tests |
| Authentication: library, sign-in, password change, forced change, TOTP, admin user screens, import of users, hashes and secrets | 5 to 8 | The largest and riskiest item. Includes `access.ts`, `auth.ts`, `proxy.ts`, 6 pages, 8 components |
| Data access layer: `src/lib/db/*`, RPC forwarding, rewrite of 90 reads, generated types | 4 to 6 | Mechanical, but wide. RLS must stay the real check |
| Realtime: triggers, SSE route, `use-live-query` swap, isolation test | 2 to 3 | |
| Tests: helpers, concurrency support, E2E seeding and admin API | 2 to 3 | |
| Operations: VPS hardening, TLS, deploy, backups with WAL archiving, monitoring, schema check script, CI | 3 to 4 | |
| Rehearsal of the cutover on a copy of production data | 2 | |
| **Total** | **19 to 28** | About 4 to 6 calendar weeks part-time. The rewrite touches auth, data access and realtime only; no business rule changes |

## 6. Cutover plan

1. **Prepare (weeks before):** VPS ready; restore the latest backup there; run the app against it; run `test:db`, `test:conc`, `test:e2e` against the copy. Fix until green.
2. **Rehearse twice** with a fresh production backup. Time the dump, the restore and the verification. Write down the timings.
3. **Announce a maintenance window** (for example Sunday 22:00 to 24:00 Bangkok). Warehouse staff finish open scans first; nothing is in progress at the freeze.
4. **Freeze:** put the old app in read-only/maintenance mode (or stop it). Confirm no writes: `select count(*) from pg_stat_activity where state = 'active' and query not like '%pg_stat_activity%'`.
5. **Final dump** with `npm run db:backup` (the same command as the rehearsals). Copy off-site.
6. **Restore** on the VPS with `npm run db:restore`. Import users, hashes and TOTP secrets (3.2).
7. **Verify** (all must pass before DNS changes): row counts per table equal; the ledger rule (`stock_levels.on_hand` equals the sum of movements per product, location, lot) holds; serial counts match; `cost_pools` match; a staff sign-in and an admin sign-in with TOTP work; one test pick on a demo product and its undo work; the public tracking page shows a known code; a customer cannot read another customer's order (run the isolation checks).
8. **Switch DNS** (lower the TTL a day before). Keep the old Supabase project untouched but unused for 14 days.
9. **Rollback:** until step 8 nothing changed for users; if verification fails, restart the old app and stop. After step 8, rollback means pointing DNS back and re-importing writes made on the VPS (so keep the window short and decide within the first hour).
10. **After:** monitor for a week; keep nightly dumps and WAL archiving; delete the old project only after the owner agrees.

## 7. What to do now to keep the move cheap

- Keep every business rule in SQL functions (already true). Do not move rules into PostgREST-only features or the Supabase dashboard.
- Reach the database only through `src/lib/db/*` and authentication only through `src/lib/auth.ts` (STANDARDS "Proposed, not yet enforced"). New code in Phase 4 follows it where practical: new queries sit in `features/<domain>/queries.ts` and use the `rpc()` wrapper.
- Do not use `supabase.channel` outside `useLiveQuery`.
- Do not add Supabase-only SQL (`storage`, `vault`, `pg_graphql`). Extensions stay in the `extensions` schema.
- Run `npm run db:backup` before each risky migration and once a week during the pilot.

## 8. สรุปภาษาไทย

- ระบบนี้ย้ายจาก Supabase ไปใช้ PostgreSQL ธรรมดาบน VPS ในไทยได้ **กฎธุรกิจทั้งหมด (สต็อก ออเดอร์ ต้นทุน รายงาน) เป็นฟังก์ชัน SQL อยู่แล้ว จึงย้ายไปได้เลยแทบไม่ต้องแก้**
- ที่ต้องเขียนใหม่มี 3 ส่วนเท่านั้น: **ระบบล็อกอิน** (รวมรหัส 2 ขั้นตอน), **ชั้นอ่านข้อมูลจากเว็บ** (แทน PostgREST ประมาณ 90 จุด) และ **การอัปเดตหน้าจอสด** (ใช้ LISTEN/NOTIFY แทน Realtime)
- ประมาณเวลา **19–28 วันทำงาน** ของโปรแกรมเมอร์ 1 คน (ราว 4–6 สัปดาห์ถ้าทำไม่เต็มเวลา) ส่วนที่หนักสุดคือระบบล็อกอิน
- รหัสผ่านเดิมของผู้ใช้ **ย้ายไปได้โดยไม่ต้องตั้งใหม่** (เก็บเป็น bcrypt) ส่วนรหัส 2 ขั้นตอนของแอดมินย้ายได้ ถ้าไม่ได้ก็ให้ลงทะเบียนใหม่ครั้งเดียว
- ตอนนี้มีคำสั่งสำรองข้อมูลแล้ว: `npm run db:backup` (ไฟล์อยู่ในโฟลเดอร์ `backups/` ซึ่งไม่ขึ้น git) และ `npm run db:restore` (ไม่ยอมกู้ลงฐานข้อมูล dev หรือ Supabase ใดๆ) **ต้องติดตั้งโปรแกรม PostgreSQL ฝั่ง client (pg_dump) ก่อน** ในเครื่องที่ทำงานเฟสนี้ยังไม่มี จึงทดสอบจริงทั้งขั้นไม่ได้ ให้ทำตามขั้นตอนในหัวข้อ 4 หนึ่งครั้ง
- หน้า **ตั้งค่า** (แอดมิน) มีมิเตอร์ขนาดฐานข้อมูลเทียบกับ 500 MB ของแพ็กเกจฟรี เตือนเมื่อเกิน 70%
- วันย้ายจริงให้ทำเป็นช่วงปิดปรับปรุงสั้นๆ ซ้อมก่อนอย่างน้อย 2 รอบ และเก็บโปรเจกต์ Supabase เดิมไว้ 14 วันเผื่อย้อนกลับ
