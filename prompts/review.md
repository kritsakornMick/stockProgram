# Phase review and fix prompts

Use **Part A** in an **Opus** session (deep review, read-only). Use **Part B** in a **Sonnet** session (apply fixes).
Replace `N` with the phase number.

---

## Part A — Review (run with Opus)

```
Review Phase N of this repository. You are a strict senior reviewer. Do not modify source code; only write the review file.

Read first: CLAUDE.md, PLAN.md, docs/STANDARDS.md, prompts/phase-N-*.md (the spec), docs/phase-N-report.md, and the git diff of this phase (find the phase's first commit via git log).

Then:
1. Run: npm run check, npm run test:e2e, and npm run test:conc (if the phase touches stock/orders). Record the results.
2. Compare the implementation against the spec line by line. List every requirement that is missing or implemented differently.
3. Hunt for bugs, focusing on:
   - Stock/ledger integrity: atomicity, negative stock, lock ordering/deadlocks, idempotency, reservation math, Bangkok date boundaries.
   - Security: tables without RLS or with over-broad policies, security definer functions without role checks or search_path, views without security_invoker, admin-client use that skips an authorization check, client-supplied customer_id/role trusted, secrets reachable by the client, missing input validation, Excel formula injection, data leaks across merchants.
   - Correctness in UI flows: double submit, stale realtime data, missing error/loading states, wrong Thai messages.
   - Tests that do not actually assert what they claim (read them).
4. For every finding give: severity (BLOCKER / MAJOR / MINOR), file:line, a concrete failure scenario (input → wrong result), and the fix you recommend. Only BLOCKER and MAJOR must be fixed before the next phase; keep MINOR brief.
5. Write everything to docs/phase-N-review.md with the BLOCKER/MAJOR list first, then spec gaps, then MINOR, then the command results. End with a short Thai summary for the owner: can we move to the next phase, yes or no, and why.
```

---

## Part B — Fix (run with Sonnet)

```
Read CLAUDE.md, docs/STANDARDS.md, prompts/phase-N-*.md and docs/phase-N-review.md.

Fix every BLOCKER and MAJOR finding in docs/phase-N-review.md, plus the spec gaps it lists. For each finding:
1. First write a test that fails because of the bug (unit, DB, concurrency or E2E, whichever fits).
2. Fix the code (a new migration if the schema changes; never edit applied migrations).
3. Confirm the new test passes and nothing else broke.
4. Commit with a message referencing the finding.

Do not change anything unrelated. If you disagree with a finding, do not skip it silently: explain why in docs/phase-N-review.md under "Responses" and leave it for the owner to decide.

When done: run the full Definition of Done from docs/STANDARDS.md §9, update docs/phase-N-report.md (a section "Review fixes" with each finding → test → commit), and end with a Thai summary for the owner.
```
