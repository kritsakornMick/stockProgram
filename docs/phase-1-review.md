# Phase 1 review

Reviewer: Opus · Date: 2026-10-07 · Scope: commits `fce4dfe..ffc9d24` against `prompts/phase-1-auth-catalog.md`, `docs/STANDARDS.md` and `docs/REQUIREMENTS.md`.

**Verdict: PASS with 2 MAJOR items.** Both are small and are folded into Task 0 of the Phase 2 prompt, so no separate fix session is needed.

## BLOCKER

None.

## MAJOR

### MAJOR-1 · Admin user actions are not attributed in `audit_log`
`src/features/users/actions.ts` creates users, changes roles, deactivates users and resets passwords through the secret-key client. The audit trigger therefore records `actor_id = null` for the most sensitive changes in the system. Requirement 85 ("who did what") and FR-102/NFR-09 are not met for them.
**Failure scenario:** an admin promotes a staff account to admin or resets someone's password. The audit log shows the change but not who made it, and an auditor from the client cannot trace it.
**Fix (Phase 2 Task 0):**
- Add `public.log_admin_action(p_action text, p_target_table text, p_target_id text, p_detail jsonb)`. It is `security definer` and admin + aal2 only. It inserts an `audit_log` row with `actor_id = auth.uid()` and `action = 'ADMIN_ACTION'`; extend the check constraint to allow it.
- Call it through the **user-scoped** client at the end of every successful admin action (create, update, deactivate, reactivate, reset password). Also call it from the customer and warehouse actions, if they use the secret-key client.
- `p_detail` never contains a password.
- DB tests cover admin aal2 (OK), admin aal1 / staff / customer / anon (FORBIDDEN).
- Add a unit or E2E check that a reset writes one row with the actor.

### MAJOR-2 · A deactivated customer's portal users keep access
`private.current_customer_id()` and `readAccessFacts()` ignore `customers.is_active`. Owner decision (2026-10-07): **deactivating a customer blocks all of its portal users.**
**Failure scenario:** a merchant's contract ends and the admin deactivates the customer. Its staff can still log in and read stock and products.
**Fix (Phase 2 Task 0):**
- `private.current_app_role()` returns null for a `customer` profile whose customer is inactive. Every helper then denies, and the app shows "บัญชีนี้ไม่มีสิทธิ์เข้าใช้งาน".
- Add DB tests for both the deactivated and the reactivated cases.

## MINOR (fix in Task 0 if cheap, otherwise note in the report)

- **MINOR-1 · `setActive()`:** if the profile update succeeds and the ban call fails, the user keeps a session but has zero access, which is the safe direction. Return a Thai warning instead of the generic UNKNOWN, so the admin knows to retry.
- **MINOR-2 · `guard_last_admin`:** two concurrent demotions of the last two admins can surface as a Postgres deadlock (`40P01`) instead of `LAST_ADMIN`. The data stays correct. Map `40P01` to a Thai "ลองใหม่อีกครั้ง" message in `toActionError` (useful for stock RPCs too).
- **MINOR-4 · Anonymous queries after sign-out:** during E2E the server logs `permission denied` (42501) from `customers.options`, `products.list` and `portal.products`. Some pages or components query before their guard has redirected the signed-out user. RLS blocks the queries, so nothing leaks, but the error logs become noise that hides real problems. Make sure every staff and portal page awaits `requireRole()` / `requireUser()` before it starts any data query (including inside Suspense children), and the E2E server log stays free of 42501.
- **MINOR-3 · `SERIAL_MODE_LOCKED`:** this checks serial history only. Phase 2 must add the "product has stock" condition once `stock_levels` exists (already in the Phase 2 prompt).

## Deviations

All deviations in `docs/phase-1-report.md` §4 were checked and are **accepted**. Notable ones:
- The profile trigger also runs on `raw_app_meta_data` updates: correct diagnosis of the Supabase `createUser` order. It never overwrites an existing profile and never reads `raw_user_meta_data`.
- LAST_ADMIN lives in the database: good.
- Import runs through route handlers, because of the 1 MB server-action body limit, and the file is re-parsed on commit: good.
- Submit stays disabled until hydration and forms use `method="post"`: an important catch, since a pre-hydration submit would have put the password in the URL.
- `authorizeAction()` returns FORBIDDEN instead of redirecting: good.

## Deferred

Accepted. Two items carry over into the Phase 2 prompt: the serial lock and the location pager.

## Command results (run by the reviewer)

| Command | Result |
|---|---|
| `npm run check` | pass: lint 0 warnings, typecheck ok, unit 120/120, DB 7/7, build ok |
| `npm run test:e2e` | pass: 48/48 (desktop + mobile), re-run after the final prettier commit |
| Client name scan (`git grep`) | 0 hits in tracked files. The name appears only in the history of `bba2bec` and `7655a03` (local, not pushed). |

## Code read by the reviewer

- **Migrations:** `130001` (roles, profiles, helpers), `130004` (products), `130007` (import), `130010` (trigger on app_metadata) and `130011` (last admin).
- **App code:** `src/lib/auth.ts`, `src/lib/access.ts` and `src/features/users/actions.ts`.
- **RLS:** every table has RLS, there are no delete policies, and customer reads are scoped by `current_customer_id()`.
- **Helpers:** all are security definer with an empty search_path.

## สรุปภาษาไทยสำหรับเจ้าของโปรเจกต์

**ผ่าน ไปเฟส 2 ได้เลย** ผมรันเทสต์ซ้ำเองแล้ว ผ่านทั้งหมด 120 + 7 ชุด ระบบ login, MFA, สิทธิ์ผู้ใช้ และการแยกข้อมูลของแต่ละร้านทำได้แน่นหนา

มี 2 เรื่องที่ต้องแก้ ใส่ไว้เป็นงานแรกของเฟส 2 แล้ว
1. **ประวัติการแก้ไขบัญชีผู้ใช้ยังไม่บอกว่าแอดมินคนไหนทำ** เช่น สร้างผู้ใช้หรือรีเซ็ตรหัสผ่าน ลูกค้ารายใหญ่ให้คะแนนเรื่อง compliance จึงต้องตอบได้ว่าใครทำอะไร
2. **ปิดใช้งานร้านค้าแล้ว พนักงานของร้านนั้นยังล็อกอินดูข้อมูลได้** ผมตัดสินให้ว่าต้องถูกปิดตามไปด้วย ถ้าคุณอยากให้เป็นแบบอื่นบอกได้
