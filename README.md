# Fulfillment System (Pinnacle Express)

Warehouse stock and fulfillment system. Next.js 16 (App Router) + Supabase (Postgres, Auth, Realtime) + Tailwind CSS v4 + shadcn/ui. The UI is Thai; code, comments and docs are English.

Project plan: [`PLAN.md`](PLAN.md). Engineering rules: [`docs/STANDARDS.md`](docs/STANDARDS.md). Visual design: [`docs/DESIGN.md`](docs/DESIGN.md). Phase prompts: [`prompts/`](prompts).

## Prerequisites

- Node.js 20 or newer (developed on Node 24) and npm
- Git
- A **dev** Supabase project. This repo never touches production before Phase 7.
- No Docker is needed. Database tests and migrations run against the remote dev project.

## Setup

```bash
npm ci
npx playwright install chromium
cp .env.example .env.local   # then fill in the values (see below)
npm run check
npm run test:e2e
npm run dev                  # http://localhost:3000
```

Fill `.env.local` from the Supabase dashboard. Each variable in [`.env.example`](.env.example) has a comment saying where to find it. Never paste these values into a chat, an issue or a commit.

| Variable                               | Where it is used                                        |
| -------------------------------------- | ------------------------------------------------------- |
| `APP_ENV`                              | server, scripts                                         |
| `NEXT_PUBLIC_APP_URL`                  | browser + server                                        |
| `NEXT_PUBLIC_SUPABASE_URL`             | browser + server                                        |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | browser + server                                        |
| `SUPABASE_SECRET_KEY`                  | **server only**                                         |
| `SUPABASE_DB_URL`                      | **scripts only** (session pooler, password URL-encoded) |
| `SUPABASE_DEV_PROJECT_REF`             | scripts (safety guard)                                  |

`NEXT_PUBLIC_SUPABASE_URL` is the bare project URL (`https://<ref>.supabase.co`), with no path. `SUPABASE_DEV_PROJECT_REF` is only the ref, not a URL.

## npm scripts

| Script                               | What it does                                                                                                                                                                                                      |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run dev`                        | Next.js dev server                                                                                                                                                                                                |
| `npm run build`                      | Production build                                                                                                                                                                                                  |
| `npm run start`                      | Serve the production build                                                                                                                                                                                        |
| `npm run lint`                       | ESLint with zero warnings allowed                                                                                                                                                                                 |
| `npm run typecheck`                  | `next typegen` (generates the route types) then `tsc --noEmit`                                                                                                                                                    |
| `npm run format`                     | Prettier, writes changes                                                                                                                                                                                          |
| `npm run test`                       | Vitest unit tests (`tests/unit`)                                                                                                                                                                                  |
| `npm run test:db`                    | SQL tests in `supabase/tests/*.test.sql` against the dev DB, each inside `BEGIN ... ROLLBACK`                                                                                                                     |
| `npm run test:conc`                  | Concurrency tests (`tests/concurrency`): parallel stock RPC calls against dev as the seeded staff user, with `TEST-CONC-` fixtures that are removed afterwards                                                |
| `npm run test:e2e`                   | Playwright, desktop Chromium and mobile (Pixel 7). Needs `npm run seed:dev` first. Starts `npm run dev` unless it is already running, signs the seed users in once, and removes its own `E2E-` records afterwards |
| `npm run db:push`                    | Applies new files in `supabase/migrations` to the dev DB. Extra flags pass through (`-- --dry-run`)                                                                                                               |
| `npm run db:types`                   | Regenerates `src/types/database.ts` (see below)                                                                                                                                                                   |
| `npm run seed:dev`                   | Seeds the dev DB (customers, warehouse, demo products, 4 test users) and writes test credentials to `.env.test.local`. Safe to run again                                                                          |
| `npm run bootstrap:admin -- <email>` | Promotes an existing Supabase Auth user to the first admin. Refuses if any admin exists                                                                                                                           |
| `npm run demo:prepare`               | Gets the dev DB ready for a rehearsal or the demo: runs the seed, re-arms the low-stock demo product, creates a **fresh** open receipt (with an invoice list) and a fresh open issue, prints the document numbers and the codes to scan. Safe to repeat; never deletes ledger rows. See `docs/DEMO.md` |
| `npm run check`                      | lint, typecheck, test, test:db, build, stopping at the first failure                                                                                                                                              |

### Generating database types

`npm run db:types` runs `supabase gen types typescript --db-url <SUPABASE_DB_URL> --schema public` and formats the result. It reads the schema straight from the dev database, so no `supabase login` is needed. Never edit `src/types/database.ts` by hand.

## Testing approach

| Layer       | Command             | Covers                                                             |
| ----------- | ------------------- | ------------------------------------------------------------------ |
| Unit        | `npm run test`      | Pure logic: env parsing, safety guard, error mapping               |
| Database    | `npm run test:db`   | Functions, grants and (from Phase 1) the RLS matrix, as real roles |
| Concurrency | `npm run test:conc` | Parallel RPC calls against dev (from the stock phase)              |
| E2E         | `npm run test:e2e`  | Critical user flows in a real browser                              |

DB tests prepend [`supabase/tests/_helpers.sql`](supabase/tests/_helpers.sql) (a `tests` schema with `create_user`, `login_as`, `login_anon`, `logout`, `assert`, `assert_eq`, `assert_throws`) and roll everything back, so they leave no data behind. Every schema change is a **new** migration in `supabase/migrations`, followed by `npm run db:push`, `npm run db:types` and the Supabase security and performance advisors.

## Safety

- **Dev-only guard.** Every script that writes to a database (`test:db`, `test:conc`, `seed:dev`, `db:push`, the E2E global setup) calls `assertDevEnvironment()` ([`scripts/lib/guard.ts`](scripts/lib/guard.ts)). It exits with code 1 unless `APP_ENV` is `development` **and** both `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_DB_URL` contain `SUPABASE_DEV_PROJECT_REF`. It prints only the reason, never a value.
- **Secrets.** `.env.local` and `.env.test.local` are gitignored; only `.env.example` (placeholders) is tracked. `SUPABASE_SECRET_KEY` and `SUPABASE_DB_URL` are never exposed to the browser. The admin client (`src/lib/supabase/admin.ts`) is `server-only` and bypasses RLS, so each call site must say why.
- **Env validation.** [`src/lib/env.ts`](src/lib/env.ts) (public) and [`src/lib/env.server.ts`](src/lib/env.server.ts) (server) validate with zod at import time and fail fast naming the bad variable, never its value.
- **Secret scan before committing:**

  ```bash
  git grep -nE "sb_secret_|sb_publishable_|service_role|eyJhbGci|postgres(ql)?://[^ ]*:[^ ]*@"
  ```

  It should only match placeholders in `.env.example`, documentation and unit-test fixtures.

- **No push without asking.** Work is committed locally; pushing and anything touching production need the owner's approval.

## Testing the camera scanner from a phone (Phase 2)

The scan screens (`/receiving/[id]`, `/issues/[id]`, `/scan/move`, `/stock/adjust`) have a "สแกนด้วยกล้อง" button. Browsers only give a page the camera over **HTTPS** (`localhost` counts as secure on the computer itself, but a phone opening `http://192.168.x.x:3000` does not). Two ways to test on a phone:

1. **A tunnel (easiest).** Run `npm run dev`, then in another terminal `npx cloudflared tunnel --url http://localhost:3000` (or `npx ngrok http 3000`). Open the `https://…` address it prints on the phone. Add that address to the Supabase dashboard under Authentication, URL Configuration, Redirect URLs if login redirects fail.
2. **Local HTTPS.** Run `npx next dev --experimental-https`, then open `https://<computer-LAN-IP>:3000` on the phone and accept the self-signed certificate warning.

The same page also works with a USB or Bluetooth barcode scanner in keyboard mode (it types the code and presses Enter), on any address. If the camera cannot open, the screen says so in Thai and the scanner or typing still works.

## First admin (Phase 1)

Self sign-up is off. After the owner steps in `docs/phase-1-report.md` (dashboard settings, create the first user in Authentication, tick "Auto Confirm"), run:

```bash
npm run bootstrap:admin -- you@example.com
```

Then log in at `/login` and enrol MFA with an authenticator app. Further users are created by the admin at `/admin/users`.

`/dev/design` is the living style guide (returns 404 when `APP_ENV=production`).

## Realtime, the portal and the PWA (Phase 3)

- **Live screens.** `useLiveQuery` (`src/lib/realtime/use-live-query.ts`) subscribes to Postgres Changes (`stock_levels`, `inbound_receipts`, `outbound_issues`, `notifications` are in the `supabase_realtime` publication; `stock_movements` is not) and refetches through a server action: debounced 300 ms, never two fetches at once, a refetch after every (re)subscribe, on window focus and every 60 s on the dashboards. If the channel fails the screen shows "กำลังเชื่อมต่อใหม่…" and rebuilds the channel with backoff (1 s up to 30 s). Realtime respects row-level security: a customer never receives events for another customer.
- **Dev channel counter.** In development a small badge at the bottom-left shows how many realtime channels are open (it must stay flat while you navigate).
- **Brand-owner portal** (`/portal`): live and read only; its data comes from the `portal_*` database functions, which take the customer from the session.
- **PWA.** `src/app/manifest.ts` + icons in `public/icons` (regenerate with `npx tsx scripts/generate-pwa-icons.ts`). There is deliberately no service worker: stock numbers must always come from the server. While the browser is offline a red banner shows and every button that changes stock is disabled.
- **Demo.** `docs/DEMO.md` (Thai) is the 10-minute script; `npm run demo:prepare` resets the starting point.
