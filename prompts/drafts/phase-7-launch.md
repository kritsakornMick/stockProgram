# Phase 7 — Hardening, pilot and production launch

## Role and ground rules
You are a senior full-stack engineer finishing a warehouse fulfillment system. The owner is a Thai beginner: explain in simple Thai, write code/docs in English, UI and manuals in Thai.

Before doing anything:
1. Read `CLAUDE.md`, `PLAN.md`, **`docs/STANDARDS.md`**, all `docs/phase-*-report.md` and `docs/phase-*-review.md`.
2. Check the repo state and run `npm run check` + `npm run test:e2e` + `npm run test:conc`. If anything is red, stop and report.
3. Make a task list. Work in order. Commit after each task. **This phase touches production: follow "Stop and ask" strictly. Never run anything against prod without the owner's explicit "yes" for that specific step.**

## Goal
Make the system safe to run for real money and real merchants: security hardening, performance check, operations docs, a production environment, a 1–2 week pilot, and manuals.

---

## A. Hardening (do on dev first)
1. **Run the `/security-review` skill** (or do an equivalent manual review) over the whole repo. Fix every finding, adding a test per fix.
2. **Content Security Policy:** nonce-based CSP following the installed Next.js version's official CSP guide. Allow only self, the Supabase project URL (https + wss), R2 presigned host for images, and `data:`/`blob:` where strictly needed (QR SVG, image previews). Roll it out as `Content-Security-Policy-Report-Only` first, browse every page with zero violations, then enforce.
3. Re-verify every item in `PLAN.md` §7 (security checklist) and tick it with evidence (test file or config path). Anything not done → list it as a blocker.
4. **Auth hardening:** confirm sign-ups are disabled, minimum password length 10, MFA enforced for admins, session/JWT expiry reviewed (explain the options to the owner), a leaked-password protection check if the plan offers it. **Self-service "forgot password"** needs working email: set up custom SMTP (recommend Resend or similar; owner action) and add `/forgot-password` + `/reset-password` flows with Thai email templates. Until SMTP exists, admins reset passwords (already built).
5. **Dependencies:** `npm audit --omit=dev` with no high/critical vulnerabilities (upgrade or document why not). Add a Dependabot config for weekly npm updates.
6. **Performance:** write `scripts/seed-volume.ts` (dev only, guarded) that creates ~50,000 movements, 5,000 orders and 2,000 products across 10 merchants. Run `EXPLAIN ANALYZE` on every report function and the main list queries; target < 500 ms for lists and < 2 s for reports at this volume. Add indexes or rewrite where needed (new migration), and record the before/after timings in the report. Run the Supabase performance advisor.
7. **Error monitoring (ask the owner):** propose Sentry (free tier) with PII scrubbing. Only add it if they agree.

## B. Production environment (each numbered step: explain → wait for the owner's "yes" → do → verify)
1. The owner creates the Supabase project `fulfillment-prod` (Singapore, **Pro plan**, so they get daily backups) and fills a **separate** `.env.production.local` (gitignored) that you template. Prod keys never go into `.env.local`.
2. Write `scripts/db-push-prod.ts`: refuses unless `APP_ENV=production`, prints the target project ref (not the secrets), shows the pending migration list, and requires typing the project ref to confirm. Run it only after the owner says yes.
3. Configure prod Auth settings (owner clicks, using your Thai checklist): sign-ups off, password min 10, MFA, Site URL = the real domain, redirect URLs, custom SMTP.
4. pg_cron jobs exist in prod (snapshots, anonymization if enabled). Verify with `select * from cron.job`.
5. R2: a separate bucket `fulfillment-prod`, CORS with the production origin only, a token scoped to that bucket, and the lifecycle rule the owner decided.
6. GitHub: ask before creating/pushing to a **private** repo. Vercel (owner action, the **Pro** plan for commercial use): import the repo, set env vars in the Vercel dashboard (Production scope only for prod keys), region close to Singapore (`sin1`), and the domain. Preview deployments must point at **dev** Supabase, never prod.
7. Bootstrap the first prod admin with `bootstrap:admin` (prod variant with the same confirmation as step 2). **Never** run `seed:dev` against prod (the guard must block it; prove it by running it with prod env and showing the refusal).
8. Smoke test prod after deploy: login + MFA, create a test merchant `ZZ-TEST`, receive 1 unit, create/pick/pack/ship an order with a photo, check tracking, then deactivate `ZZ-TEST`. Record the results.

## C. Backup and restore drill
- Document in `docs/runbook.md`: where the backups are (Supabase Pro daily), how to download one, and how to restore into a **scratch** project (never over prod).
- Actually perform a drill: `pg_dump` of prod (schema + data) → restore into the dev project **after asking the owner** (it overwrites dev data), or into a temporary new project → verify the row counts of key tables and that `tests.assert_ledger_consistent()` passes on the restored data. Record the time it took.
- Runbook sections: leaked key rotation (Supabase keys, R2 token, HMAC secret) step by step; a user locked out / lost MFA (admin un-enrolls the factor via the admin API; build a guarded admin action for this if missing); a wrong stock adjustment (reverse with a new adjustment, never edit the ledger); R2 outage (packing continues with `require_pack_photo` temporarily off: who may flip it, and audited); how to deploy and roll back on Vercel.

## D. Pilot (1–2 weeks)
- `docs/pilot-plan.md` (Thai): scope (1–2 friendly merchants, real goods), roles, a daily checklist (morning: open the dashboard, check overdue; evening: cycle-count 20 random locations), an issue log template (date, who, what happened, screenshot, severity), success criteria: **stock accuracy ≥ 99.5% on cycle counts, zero oversell, ≥ 95% orders shipped within SLA, zero cross-merchant data leaks, no data loss**, and exit/rollback criteria (when to stop the pilot and go back to the old process).
- Create a `/admin/feedback` page or simply use the issue log doc (keep it simple; ask the owner which).

## E. Manuals (Thai, with screenshots from `docs/screenshots/`)
- `docs/manual/staff.md`: login, receiving with scanning, moving, adjusting, picking, packing with photos, shipping, returns, counting, what each error message means and what to do.
- `docs/manual/admin.md`: users and MFA, merchants, warehouses/locations and label printing, settings, approvals, billing, reports, audit log, the "what to do when…" section from the runbook.
- `docs/manual/merchant.md`: portal tour, reading the stock card, exporting, sharing tracking links, invoices.
- Write them for non-technical warehouse staff: short sentences, numbered steps, one screenshot per step where useful.

## Stop and ask the owner
Every step in section B; SMTP provider; Sentry; the restore drill target; the pilot merchants and dates; anything that costs money.

## Definition of Done (in addition to STANDARDS §9)
- Security review findings fixed, CSP enforced with zero violations, PLAN §7 fully ticked with evidence.
- Prod deployed and smoke-tested; restore drill done and timed; runbook and three manuals written.
- `docs/phase-7-report.md` includes a **go-live checklist** the owner signs off before the pilot starts, and a post-pilot checklist for the full launch.
