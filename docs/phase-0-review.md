# Phase 0 review

Reviewer: Opus · Date: 2026-10-07 · Scope: commits `815e505..bba2bec` against `prompts/phase-0-setup.md` and `docs/STANDARDS.md`.

**Verdict: PASS. No BLOCKER or MAJOR findings.** The three MINOR items below are folded into Task 0 of the Phase 1 prompt, so no separate fix session (Part B) is needed.

## BLOCKER / MAJOR

None.

## Spec gaps

None. Every task in the Phase 0 prompt is implemented. The deviations listed in `docs/phase-0-report.md` §4 were checked and are **accepted**:

- `env.ts` / `env.server.ts` split: correct, a `server-only` import cannot live in a file that client code imports.
- Stricter guard (20-character ref pattern): good.
- `idem_begin` treats another user's key as a conflict and requires `auth.uid()`: good, it closes a cross-user response leak. Phase 1+ RPCs must therefore call it only for authenticated callers (they all are).
- Revoking `public.rls_auto_enable()` from the API roles: good catch (see MINOR-1 for portability).
- Real `tests.create_user` instead of a stub, `tests.logout()` keeping claims: fine, documented in `_helpers.sql`.
- Types generated through MCP, `db:push --yes`, CLI called with an argument array: fine.

## MINOR

### MINOR-1 · `supabase/migrations/20261007111509_lock_down_rls_auto_enable.sql:5`
`revoke all on function public.rls_auto_enable() …` fails with "function does not exist" on any project that does not ship this Supabase-managed function. **Failure scenario:** Phase 7 creates the prod project; if Supabase has renamed or dropped the helper by then, `db push` stops at this migration and nothing after it is applied.
**Fix:** wrap the revoke in a `do $$ … if to_regprocedure('public.rls_auto_enable()') is not null then execute 'revoke …'; end if; $$;` block.
**Owner-approved exception to STANDARDS §5.1:** edit this applied migration in place instead of adding a new one. On dev the function exists, so the conditional version does exactly what the applied version did, and no other database has run it yet. Record the exception in the Phase 1 report.

### MINOR-2 · `src/proxy.ts:11`
The matcher is written in a normal string literal, so `\.` becomes `.` and the pattern `.*\.(?:svg|png|…)$` effectively becomes `.*.(?:svg|png|…)$`. **Failure scenario:** a future route whose path merely *ends* in those letters (e.g. `/reports/export-png` or `/labels/print-svg`) skips the proxy, so its Supabase session is not refreshed and the user is unexpectedly logged out on that page.
**Fix:** escape it as `\\.` (as in the Next.js docs) and add a unit test that matches the regex against `/labels/print-svg` (proxy runs) and `/logo.svg` (proxy skipped).

### MINOR-3 · `next.config.ts:31–39`
`partialPrefetching: true` and the `turbopack.rules` entry for `*.css` were not in the spec and the report does not explain them. **Risk:** unexplained experimental flags make future upgrades harder to reason about.
**Fix:** keep them only if the installed Next.js docs say they are needed (then add a one-line comment with the reason); otherwise remove them and confirm `npm run check` still passes.

### Accepted limitations (track, no action now)
- `scripts/lib/db.ts` uses `rejectUnauthorized: false`. Acceptable for dev; already on the Phase 7 checklist.
- `npm audit`: 5 high findings in dev-only lint tooling (`braces` via `eslint-config-next`). Re-check on the next Next.js release.
- `db:push` passes the DB URL as a CLI argument, so it is visible in the local process list while the command runs. Acceptable on a single-user dev machine.

## Command results (run by the reviewer)

| Command | Result |
|---|---|
| `npm run check` | pass: lint 0 warnings, typecheck ok, unit 25/25, DB 1/1, build ok |
| `npm run test:e2e` | not re-run by the reviewer (port 3000 was occupied by another local app); Sonnet's clean-clone run passed 4/4 |
| `npm run test:conc` | n/a (no stock code yet) |
| Secret check | `.env*` is ignored except `.env.example`; `git ls-files` shows no env or key files |

## Owner decisions taken during review (2026-10-07)

- `docs/CLIENT-RFP.md` contains a client's confidential requirements. It moves to **`docs/private/`, which is gitignored**, so it never reaches GitHub. Phase prompts copy only the technical requirements they need.
- The owner's pending `PLAN.md` edits (first-client section, data-model additions, new phase order) are intended and should be committed in Phase 1 Task 0.

## สรุปภาษาไทยสำหรับเจ้าของโปรเจกต์

**ผ่าน ไปเฟส 1 ได้เลย** โค้ดเฟส 0 แน่นหนา ผมรันตรวจซ้ำเองแล้วผ่านทุกข้อ ไม่มีปัญหาร้ายแรง
- เจอเรื่องเล็ก 3 ข้อ: migration หนึ่งไฟล์อาจพังตอนสร้างฐานข้อมูลจริง, เงื่อนไขในไฟล์ proxy เขียนพลาดเล็กน้อย, และมีค่าตั้งค่าที่ไม่ได้อธิบายไว้ ผมใส่ให้ Sonnet แก้เป็นงานแรกของเฟส 1 จะได้ไม่ต้องเปิด session แก้แยก
- สิ่งที่ Sonnet ทำเกินสั่งทุกข้อเป็นการตัดสินใจที่ดี โดยเฉพาะการปิดช่องที่ผู้ใช้คนหนึ่งอาจเห็นข้อมูลของอีกคน
- ไฟล์สรุปงานลูกค้ารายแรก ย้ายไปโฟลเดอร์ `docs/private/` ที่ git ไม่เก็บ จะไม่หลุดขึ้น GitHub
