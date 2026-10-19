# Review: report gaps (branch `report-gaps`, built by Codex)

Date: 2026-10-19. Reviewer: Claude (Opus). Verdict: **PASS with one fix applied**; full E2E pending the seed decision.

## Read
- All four migrations line by line; `ship_core` and `shipment_rows` diffed against their previous definitions
  (only the activity column, proof count, activity search and the five-status filter changed).
- Proof service and routes (`proof-service.ts`, `proof-file.ts`, both route files), `authorizeFileRequest`, `putFile`.
- SQL test `540_report_gaps.test.sql`; portal proof page; proofs component (read-only by default, editable only on the staff page).
- Grep of the whole diff for money fields: none. `src/app/track` unchanged.

## Checked and fine
- Every new RPC checks the role first; private helpers revoked from clients and guarded inside (migration 02).
- `shipment_proofs`: RLS on, select only (staff or own customer), writes only through RPCs, audited; 5-file limit under a row lock.
- Uploads: size limit before and after parsing, magic bytes for WebP/JPEG/PDF must match the declared type, key built server-side
  in the issue's folder, DB re-checks folder and extension, orphan cleanup only when no row references the key.
- Proof GET uses the user's client, so RLS decides; anon 401, other customer 404; signed URL redirect with no-store and no-referrer.
- Reports: no money columns (asserted by test), customer B gets nothing of customer A, keyset cursor validated, received date only for lots.

## Fix applied by the reviewer
- `portal_shipment_lines` ignored `feature_portal` (the prompt wrongly said "no feature switch"). Migration
  `20261019090004_portal_report_follows_portal_switch.sql` makes it use `private.portal_customer()` like every other
  portal RPC; test 540 now expects `FEATURE_DISABLED` with the portal off; contracts doc updated.

## Minor notes (no change)
- Migration 02 patches function bodies with string replace; it fails loudly on an unexpected shape, acceptable.
- A removed proof's already-issued signed URL stays valid up to one hour (documented).

## Re-run by the reviewer
- `npm run check`: lint, typecheck, unit 1199/1199, SQL 48/48, build — PASS (before the fix).
- After the fix: SQL 48/48 PASS; E2E `report-gaps.spec.ts` + `shipments.spec.ts` on desktop + mobile: 22/22 PASS.
- Full E2E suite: not re-run; 16 old tests need the seed customers (SHOP-A, SHOP-B, BRAND-DEMO) that were wiped at the
  owner's request. Waiting for the owner to allow `npm run seed:dev`.
