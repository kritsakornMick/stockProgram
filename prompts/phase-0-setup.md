# Phase 0 — Project foundation and safety rails

## Role and ground rules
You are a senior full-stack engineer building a warehouse fulfillment system for a Thai owner who is a **beginner developer**. Explain things to them in simple Thai. Write code, comments and docs in English. All UI text is Thai.

Before doing anything:
1. Read `CLAUDE.md`, `PLAN.md` and **`docs/STANDARDS.md` (mandatory; it overrides your habits)**.
2. Turn this prompt into a task list and work through it in order. Commit after each completed task.
3. Work autonomously until the Definition of Done passes. Only stop for the items under **Stop and ask**.

## Goal
Build an empty but production-grade skeleton: Next.js + Supabase wired up, env validation, safety guards, all four test layers working with one sample test each, and a one-command `npm run check`. No business features yet.

---

## Task 0 — Preflight (stop if it fails)
- Print the absolute project path. **If it is inside OneDrive, or contains spaces or non-ASCII characters, STOP.** Explain in Thai that OneDrive syncing `node_modules` causes file locks and EPERM errors, and that Thai characters in paths break some tools. Ask the owner to move the folder to something like `C:\dev\fulfillment` and reopen the session there. Do not continue until the path is safe.
- Check `node -v` (need ≥ 20), `npm -v`, `git --version`. Report the versions.

## Task 1 — Scaffold
- The folder already contains `CLAUDE.md`, `PLAN.md`, `docs/`, `prompts/`. **Do not overwrite or delete them.** If `create-next-app` refuses a non-empty folder, scaffold into a temp folder inside the scratchpad, then move the generated files in without clobbering existing ones.
- Use `create-next-app@latest` with: TypeScript, ESLint, Tailwind CSS, App Router, `src/` directory, import alias `@/*`, npm.
- `git init` if needed. `.gitignore` must include: `node_modules`, `.next`, `.env*.local`, `.env.test.local`, `/playwright-report`, `/test-results`, `/blob-report`, `*.log`, `.DS_Store`, `supabase/.temp`, `supabase/.branches`.
- `tsconfig.json`: `strict: true`, `noUncheckedIndexedAccess: true`, `noFallthroughCasesInSwitch: true`.
- Install: `@supabase/supabase-js @supabase/ssr zod server-only`. Dev: `vitest @vitest/coverage-v8 prettier prettier-plugin-tailwindcss eslint-config-prettier pg @types/pg tsx dotenv @playwright/test supabase`.
- Run `npx playwright install chromium` (only chromium).
- Initialize shadcn/ui using the CLI that matches the installed Tailwind version. Add only `button`, `input`, `label`, `card`, `sonner` for now.
- Add the Thai font via `next/font` (IBM Plex Sans Thai, weights 400/500/600/700) as the default sans font.

## Task 2 — npm scripts
Add to `package.json` (scripts that read env vars load `.env.local` with dotenv; on Windows, use `tsx` scripts instead of inline shell env syntax):
| script | does |
|---|---|
| `dev`, `build`, `start` | Next defaults |
| `lint` | `next lint` or `eslint .` (whatever the installed Next version supports) with `--max-warnings=0` |
| `typecheck` | `tsc --noEmit` |
| `format` | `prettier --write .` |
| `test` | `vitest run` |
| `test:db` | `tsx scripts/run-db-tests.ts` |
| `test:conc` | `tsx scripts/run-concurrency-tests.ts` (exits 0 with "no tests yet" for now) |
| `test:e2e` | `playwright test` |
| `db:push` | `tsx scripts/db-push.ts`: calls `assertDevEnvironment()`, then runs `npx supabase db push --db-url <SUPABASE_DB_URL>` without echoing the URL |
| `db:types` | `tsx scripts/db-types.ts`: generates `src/types/database.ts` (prefer the Supabase MCP `generate_typescript_types`. If you use the CLI, document the exact command). Then runs prettier on it |
| `seed:dev` | `tsx scripts/seed-dev.ts` (stub for now: guard + "nothing to seed yet") |
| `check` | lint → typecheck → test → test:db → build, stopping at the first failure |

## Task 3 — Environment and guards
- `.env.example` with every variable from STANDARDS §2 that Phase 0 needs (`APP_ENV`, `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `SUPABASE_DB_URL`, `SUPABASE_DEV_PROJECT_REF`), placeholder values only, a comment on each saying where to find it.
- Create `.env.local` as a **copy of `.env.example` with empty values** (never fill it yourself with real keys).
- `src/lib/env.ts` per STANDARDS §2 (zod, `serverEnv` with `server-only`, `publicEnv`, no values in error messages).
- `scripts/lib/guard.ts` → `assertDevEnvironment()` per STANDARDS §2. Unit-test the guard logic (pure function `isDevEnvironment(env)`) with Vitest: passes for matching refs, fails for a mismatched ref, a missing ref or `APP_ENV=production`.

## Task 4 — Supabase clients
Following the **current** `@supabase/ssr` docs for the installed version:
- `src/lib/supabase/client.ts` (browser), `server.ts` (cookies, RLS), `admin.ts` (secret key, `server-only`, `auth: { persistSession: false, autoRefreshToken: false }`), `proxy.ts` (session refresh helper).
- Root `middleware.ts` **or** `proxy.ts` (whichever the installed Next.js expects) that refreshes the session on every request except static assets.

## Task 5 — Owner action: create the dev Supabase project (STOP and ask)
Give the owner these steps in Thai, then wait:
1. **Already done by the owner:** the dev project exists in the watc2548@gmail.com account. Organization "Speedy-work", project name **`Fullfillment`**, ref **`prwxwecmfoudzkxdnqll`**, region ap-southeast-1 (Singapore). Use it as the dev project (`SUPABASE_DEV_PROJECT_REF=prwxwecmfoudzkxdnqll`). Do not create another one. Ask the owner whether they saved the DB password in a password manager; if not, they can reset it under Project Settings → Database.
2. Project Settings → API Keys: copy the **Publishable key** and **Secret key** (or the legacy `anon` and `service_role` keys if only those exist) into `.env.local`.
3. Connect button → **Session pooler** connection string → paste into `SUPABASE_DB_URL` with the real password (URL-encode special characters like `@ # / ?` in the password).
4. Fill `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_DEV_PROJECT_REF` (the ref in the URL), `APP_ENV=development`, `NEXT_PUBLIC_APP_URL=http://localhost:3000`.
5. Remind them: **do not paste any key into the chat.** Say "เสร็จแล้ว" when done.

After they confirm, verify by loading env (without printing values) and connecting.

**Then check Supabase MCP access:** call `list_projects`. If `fulfillment-dev` (ref = `SUPABASE_DEV_PROJECT_REF`) is **not** listed, the connector is logged into a different Supabase account. Stop and give the owner these options in Thai:
- (a) recommended: in the watc2548 account → Organization → Team → invite the email of the account the Supabase connector uses (role Developer). Both accounts' projects then stay visible.
- (b) or reconnect the Supabase connector in Claude's connector settings and log in as watc2548@gmail.com.

Until access works, use the CLI fallbacks (`db:push` via `--db-url`; for types, the owner runs `npx supabase login` with the watc2548 account, then use `supabase gen types typescript --project-id <ref>`). Advisors require MCP or the dashboard (Advisors page). Do not mark the DoD done without an advisor check.

## Task 6 — First migration and DB test harness
- `npx supabase init` (creates `supabase/`). Keep `config.toml`.
- Migration `..._foundation.sql`:
  - `create schema if not exists private; revoke all on schema private from public, anon; grant usage on schema private to authenticated;`
  - `public.app_health()` returns `jsonb_build_object('ok', true, 'time', now())`, `security invoker`, `set search_path = ''`, executable by `anon, authenticated`.
  - `public.idempotency_keys` table + `private.idem_begin` / `private.idem_finish` exactly as STANDARDS §5.9, RLS enabled with **no** client policies, `revoke all … from anon, authenticated`.
  - `private.raise_error(code text, detail text default null)`: a tiny helper that raises per STANDARDS §5.11.
- `npm run db:push`, then `npm run db:types`, then run advisors.
- `supabase/tests/_helpers.sql` with every helper listed in STANDARDS §8 that does not need later tables (`create_user` may be stubbed until Phase 1 adds profiles. Document that).
- `scripts/run-db-tests.ts`: guard → for each `supabase/tests/*.test.sql` in alphabetical order: open a client, `BEGIN`, run helpers + file, `ROLLBACK` in `finally`, print PASS/FAIL with the error message and file name, exit code 1 on any failure. Use a statement timeout of 30s.
- `supabase/tests/000_foundation.test.sql`: asserts `app_health()` works for anon; `idempotency_keys` is not selectable by `authenticated`; `idem_begin` returns null for a new key, returns the stored response after `idem_finish` for the same request, and raises `IDEMPOTENCY_CONFLICT` for a different request with the same key.

## Task 7 — Error registry and result type
- `src/lib/errors.ts`: `ERROR_MESSAGES: Record<ErrorCode, string>` (Thai), `type ActionResult<T>`, `toActionError(e: unknown)` that maps a Postgres/PostgREST error whose message equals a known code to `{ code, message }`, and otherwise returns `{ code: 'UNKNOWN', message: 'เกิดข้อผิดพลาด กรุณาลองใหม่' }` (it logs the raw error server-side without personal data).
- Codes so far: `FORBIDDEN`, `IDEMPOTENCY_CONFLICT`, `IMMUTABLE_RECORD`, `VALIDATION_FAILED`, `NOT_FOUND`, `UNKNOWN`.
- Vitest tests for `toActionError`.

## Task 8 — Base app shell
- Root layout: `lang="th"`, Thai font, Sonner toaster, metadata title `Pinnacle Express · ระบบคลังสินค้า`. Do not touch `assets/brand/` (it is used in Phase 1).
- `/` page: heading "Pinnacle Express" with the subtitle "ระบบคลังสินค้า", plus a server-rendered status line that calls `app_health()` and shows "เชื่อมต่อฐานข้อมูลสำเร็จ" or a Thai error (no stack trace).
- `next.config` security headers for all routes: `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`, `Permissions-Policy: camera=(self), microphone=(), geolocation=()`, `Strict-Transport-Security` (only in production). `poweredByHeader: false`. A full CSP comes in Phase 7.

## Task 9 — E2E harness
- `playwright.config.ts`: `webServer` runs `npm run dev` on port 3000 (reuse an existing server locally), projects `desktop-chromium` and `mobile` (Pixel 7 device), `trace: 'on-first-retry'`, `retries: 0` locally.
- Global setup calls `assertDevEnvironment()`.
- `tests/e2e/smoke.spec.ts`: home page shows "Pinnacle Express", "ระบบคลังสินค้า" and "เชื่อมต่อฐานข้อมูลสำเร็จ". Response headers include `x-frame-options: DENY`.

## Task 10 — Docs and commit
- `README.md` (English): prerequisites, setup steps, every npm script, the testing approach, and a "Safety" section about the guard and secrets.
- Update `CLAUDE.md` only if a command name changed (keep it short).
- Run the full DoD. Write `docs/phase-0-report.md`. Commit.

---

## Stop and ask the owner
- Task 0 path problem · Task 5 Supabase setup · any command that needs their login or payment · anything that would change files outside this repo.

## Phase-specific acceptance (in addition to STANDARDS §9)
- `npm run check` and `npm run test:e2e` pass from a clean clone after `npm ci` plus filling `.env.local`.
- Temporarily setting `APP_ENV=production` makes `npm run test:db` refuse to run (verify, then restore).
- `git grep` secret scan is clean. `.env.local` is not tracked (`git ls-files | grep -i env` shows only `.env.example`).
