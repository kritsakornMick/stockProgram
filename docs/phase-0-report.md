# Phase 0 report: project foundation and safety rails

## 1. ⚠️ Needs owner action / decisions

1. **Git push is not done.** There is no GitHub repo yet. Create a **private** repo and tell me, then I can add the remote and push (STANDARDS §2: push needs approval). Nothing has left this machine.
2. **Two files are not mine and were left uncommitted:**
   - `docs/CLIENT-RFP.md` (untracked). It says the source brief is Business Confidential. Decide whether it belongs in Git at all, even in a private repo.
   - Your pending edits in `PLAN.md` (first-client section, phase order). I committed only the Phase 0 checkbox lines and left the rest in the working tree.
3. **Optional, for `npm run db:types`:** run `npx supabase login` once with the watc2548 account. Until then types are generated with the Supabase MCP tool (done for this phase). Without either, `db:types` fails with a clear message.
4. **Fixed in `.env.local` (non-secret values only):** `APP_ENV` was `developmen`, `NEXT_PUBLIC_APP_URL` had a stray `APP_ENV=` prefix, `NEXT_PUBLIC_SUPABASE_URL` had a `/rest/v1/` suffix, `SUPABASE_DEV_PROJECT_REF` was a full URL instead of the ref. The three secret values were never printed. Please confirm the DB password is saved in a password manager.
5. **Git identity:** none was configured. I set `user.name`/`user.email` **locally in this repo only** (`mickie20051`, `mickie20051@gmail.com`). Change it if you want different authorship.

## 2. What was built

- **Scaffold:** Next.js 16.4.0 (App Router, `src/`, `@/*`), TypeScript strict + `noUncheckedIndexedAccess` + `noFallthroughCasesInSwitch`, Tailwind v4, ESLint + Prettier, `.gitignore`, `.gitattributes`. Existing `CLAUDE.md`, `PLAN.md`, `docs/`, `prompts/`, `assets/` untouched.
- **UI base:** shadcn/ui (`button`, `input`, `label`, `card`, `sonner`) in `src/components/ui/`; IBM Plex Sans Thai (400–700) and IBM Plex Mono (500) via `next/font` in `src/app/layout.tsx`; "Warehouse Bold" color tokens and 3/4/6px radii in `src/app/globals.css`.
- **Env + guard:** `.env.example`, empty `.env.local` (filled by the owner), `src/lib/env.ts` (public), `src/lib/env.server.ts` (server-only), `scripts/lib/guard.ts` (`isDevEnvironment` + `assertDevEnvironment`), `scripts/lib/load-env.ts`, `src/lib/logger.ts`.
- **Supabase clients:** `src/lib/supabase/{client,server,admin,proxy}.ts` and `src/proxy.ts` (Next 16 name for middleware), all typed with `Database`.
- **Database (dev project `prwxwecmfoudzkxdnqll`):** three migrations in `supabase/migrations/`:
  - `*_foundation.sql`: `private` schema, `public.app_health()`, `public.idempotency_keys` (RLS on, no client access), `private.idem_begin` / `idem_finish`, `private.raise_error`
  - `*_lock_down_rls_auto_enable.sql`: closes the advisor warnings on Supabase's `rls_auto_enable()`
  - `*_fix_raise_error_null_detail.sql`: bug fix found by the new test (see §4)
- **DB tests:** `supabase/tests/_helpers.sql`, `supabase/tests/000_foundation.test.sql`, `scripts/run-db-tests.ts` (BEGIN … ROLLBACK, 30 s timeout, PASS/FAIL per file).
- **Scripts:** `scripts/{db-push,db-types,seed-dev,run-concurrency-tests,run-db-tests}.ts` and `scripts/lib/{db,supabase-cli}.ts`; npm scripts in `package.json`.
- **Errors:** `src/lib/errors.ts` (`ERROR_MESSAGES`, `ErrorCode`, `ActionResult<T>`, `toActionError`).
- **App shell:** Thai root layout with Sonner, home page `src/app/page.tsx` (heading, subtitle, streamed DB status line), security headers + `poweredByHeader: false` in `next.config.ts`.
- **E2E:** `playwright.config.ts` (desktop-chromium + Pixel 7), `tests/e2e/global-setup.ts`, `tests/e2e/smoke.spec.ts`.
- **Docs:** `README.md`, this report, screenshots in `docs/screenshots/phase-0/` (`home-desktop.png`, `home-mobile.png`).

## 3. Verification

| Check | Result |
|---|---|
| `npm run lint` | 0 errors, 0 warnings |
| `npm run typecheck` | 0 errors |
| `npm run test` | 25 passed, 0 failed (3 files: guard 8, env 4, errors 13) |
| `npm run test:db` | 1 file passed, 0 failed. After the run, no `tests` schema, no test users, no idempotency rows remain in dev |
| `npm run test:conc` | exits 0, "No concurrency tests yet." (phase touches no stock/orders) |
| `npm run test:e2e` | 4 passed, 0 failed (2 tests × desktop + mobile) |
| `npm run build` | succeeds; `/` is Partial Prerender, `src/proxy.ts` registered |
| `npm run check` | passes end to end |
| Clean clone (`git clone`, copy `.env.local`, `npm ci`, `npm run check`, `npm run test:e2e`) | all pass |
| Supabase security advisors (dev) | no warnings. One INFO: `idempotency_keys` has RLS and no policies, which is intended (STANDARDS §5.9) |
| Supabase performance advisors (dev) | no findings |
| `APP_ENV=production npm run test:db` | refused: "APP_ENV must be 'development'", exit 1. `.env.local` was not modified |
| Wrong `SUPABASE_DEV_PROJECT_REF` | refused: URL does not point at the dev project |
| `git grep` secret scan | only placeholders, docs and fake unit-test fixtures. A second scan for the **actual** key and DB URL/password values found them in 0 tracked or working-tree files |
| `git ls-files \| grep -i env` | `.env.example` (plus source files whose names contain "env") |
| Browser check | home page screenshotted at 1280 px and Pixel 7 width, Thai font confirmed in computed style |
| MCP project check | `list_projects` shows the dev project, ref equals `SUPABASE_DEV_PROJECT_REF`. Every MCP call used that ref |

## 4. Deviations from the prompt and why

- **`@types/node@^24`** instead of the scaffold's `^20`: Vitest 5 needs `^22 || >=24`, and the machine runs Node 24. Avoided `--force`.
- **`typecheck` is `next typegen && tsc --noEmit`:** Next 16 generates the global `LayoutProps` type; a clean clone fails `tsc` without it.
- **`src/lib/env.server.ts` added.** The prompt put `serverEnv` (with `server-only`) and `publicEnv` in `env.ts`, but a file importing `server-only` cannot be imported by client code, and `publicEnv` must be. `env.ts` holds `publicEnv` and the shared parser; `env.server.ts` holds `serverEnv`. `serverEnv` has only `APP_ENV` and `SUPABASE_SECRET_KEY`: the DB URL and project ref are for scripts, so the running app never sees them.
- **Guard is stricter than the spec:** the dev ref must look like a real project ref (20 lowercase letters/digits), so a blank or short value cannot match any URL.
- **`private.idem_begin` also treats a key owned by another user as `IDEMPOTENCY_CONFLICT`** and requires an authenticated caller (`FORBIDDEN` otherwise). Without this, a user who guessed a key could read someone else's stored response.
- **Bug found by the first DB test run:** `raise_error(code)` without a detail failed ("RAISE statement option cannot be null"). Fixed in a new migration, not by editing the applied one (STANDARDS §5.1).
- **Extra migration for `public.rls_auto_enable()`:** Supabase's own event-trigger function was executable via the REST API by `anon`/`authenticated` (advisor lints 0028/0029). STANDARDS §5.2 requires fixing security warnings. Event triggers do not check EXECUTE when they fire, so only the API route is closed.
- **`tests.create_user` really inserts into `auth.users`** (role and customer id in `raw_app_meta_data`) rather than being a stub. It takes `p_role text` because the `app_role` enum arrives in Phase 1, and the profile trigger does not exist yet.
- **`tests.logout()` resets the role but keeps the JWT claims**, so a test can call security-definer helpers (which clients cannot execute) as "that user". Documented in `_helpers.sql`.
- **`src/types/database.ts` came from the Supabase MCP tool**, not the CLI (not logged in). The prompt allows this.
- **`db:push` passes `--yes`** so it is non-interactive. Scripts call the Supabase CLI through Node with an argument array (no shell), so a URL-encoded password is never re-parsed or echoed.
- **`src/proxy.ts`, not `middleware.ts`:** Next 16 renamed it; the project uses `src/`.
- **Toaster uses a fixed light theme** and `next-themes` was removed: v1 has no dark mode (DESIGN §8).
- **`target` raised to ES2022** (for `Object.hasOwn`). `vitest.config.mts` uses `.mts` to avoid a CJS/ESM warning.
- **shadcn defaults to the `base-nova` style on Base UI** with the `cn` helper package. I overrode radii and color tokens to DESIGN.md; component class names still come from the generator.
- **`AGENTS.md`** (written by `create-next-app` / `next dev`) is committed, since Next re-creates it anyway.

## 5. Known limitations

- **DB TLS is not certificate-verified** (`rejectUnauthorized: false` in `scripts/lib/db.ts`). Traffic is encrypted, but Supabase's CA is not in Node's trust store. Dev database only. Fix: ship the Supabase CA file and verify (before Phase 7).
- **`npm audit` reports 5 high findings**, all in `braces` via `eslint-config-next` → `fast-glob` (dev tooling only, stack exhaustion on crafted glob patterns). `npm audit fix --force` would downgrade to `eslint-config-next@14`, so it was not applied. Re-check when Next ships an update.
- **`supabase/config.toml` is the CLI default.** It is not used for anything yet (no local stack, no Docker).
- **`next dev` shows a floating "N" dev-tools button** in screenshots. It does not appear in production builds.
- **Only the dev project exists.** Prod comes in Phase 7.
- **No CI yet.** `npm run check` and `npm run test:e2e` are run by hand.
- **Unit tests cover only the guard, env parsing and error mapping.** The Supabase clients and proxy are exercised only through the E2E smoke test.

## 6. Proposed additions (not built)

- `/dev/design` living style guide (DESIGN.md §9), probably with the first real screens in Phase 1.
- A GitHub Actions workflow running `npm run check` and `npm run test:e2e` with dev secrets in repo secrets.
- A script that downloads the Supabase CA and enables verified TLS for `scripts/lib/db.ts`.
- A `db:types` mode that uses the Management API token from an env var, so types can be generated without `supabase login`.
- A pre-commit hook running the secret-scan `git grep` from STANDARDS §9.
- Dependabot or Renovate for dependency updates.

## 7. สรุปภาษาไทย

- เฟส 0 เสร็จแล้ว: มีโปรเจกต์เว็บ Next.js ต่อกับ Supabase (โปรเจกต์ dev) ได้จริง เปิดที่ http://localhost:3000 แล้วจะเห็น "Pinnacle Express · ระบบคลังสินค้า" และข้อความ "เชื่อมต่อฐานข้อมูลสำเร็จ"
- มีตัวกันพลาด: สคริปต์ที่เขียนลงฐานข้อมูลจะไม่ยอมทำงานถ้าไม่ได้ชี้ไปที่โปรเจกต์ dev ลองตั้งเป็น production แล้ว ระบบปฏิเสธจริง
- มีเทสต์ 4 ชั้นพร้อมใช้ (unit 25, ฐานข้อมูล 1 ไฟล์, ยิงพร้อมกัน ยังไม่มี, เปิดเบราว์เซอร์จริง 4 รายการ) และรัน `npm run check` คำสั่งเดียวเช็คทุกอย่าง ผ่านหมด รวมถึงทดสอบจากโฟลเดอร์ clone ใหม่
- ตัวตรวจความปลอดภัยของ Supabase ไม่มีคำเตือน เหลือแค่ข้อมูลแจ้งเตือน 1 ข้อที่ตั้งใจไว้
- ไม่มีคีย์ลับหลุดเข้า Git (ตรวจทั้งแบบรูปแบบคีย์และแบบค่าจริงของคุณ)
- ผมแก้ค่าที่พิมพ์ผิดใน `.env.local` ให้ 4 จุด (ไม่ใช่ความลับ) ลองเช็คอีกทีว่ารหัสผ่านฐานข้อมูลเก็บไว้ในที่ปลอดภัย
- สิ่งที่คุณต้องทำ: (1) สร้าง GitHub repo แบบ private แล้วบอกผม จะได้ push ให้ (ผมยังไม่ push อะไรเลย) (2) ตัดสินใจเรื่องไฟล์ `docs/CLIENT-RFP.md` ว่าจะเก็บใน Git ไหม เพราะเป็นข้อมูลลับทางธุรกิจ (3) ถ้าต้องการสร้าง types ด้วยคำสั่ง `npm run db:types` ให้รัน `npx supabase login` ครั้งเดียว
