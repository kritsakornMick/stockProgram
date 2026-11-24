# Consumer database contracts

Implements `prompts/consumer-database.md`, with its **UPDATE 2026-10-20 taking precedence**. Branch `consumer-db` starts at current `main` (`1e5254f`); `report-gaps` is already an ancestor. Development target: `prwxwecmfoudzkxdnqll` only. No production deployment or remote push.

## Access and privacy

`feature_consumers` enables the module. Admins with current admin rights have processing access; active staff additionally need `profiles.consumer_access`. Admins manage this flag on the staff user's edit page using `set_consumer_access`. Customers get masked reports, member lists, journeys, reasoned reveals and exports **only for their session's brand**, while `feature_portal` is on. They never import, key in, change campaigns, merge, erase, purge or read the access log.

All public module tables enable RLS, define a staff SELECT policy, revoke **all direct privileges** from `PUBLIC`, `anon` and `authenticated`, and have a redacting audit trigger. Clients use guarded, user-scoped definer RPCs. This is deliberately stronger than granting flagged staff raw SELECT: raw access would bypass masking and reveal logging. Private counters also have RLS, a policy and audit. No private processing helper has client EXECUTE privileges. The permission policy helper is the exception.

Search terms travel in POST bodies (Server Actions), never URL parameters. IDs in member URLs are opaque UUIDs. Names, phones and emails are masked by default, including candidates, import previews, history and exports. Full values require a 5–200 character purpose; SQL rejects email addresses and phone-like strings in purposes. The UI instructs users not to enter names or contact details as a purpose. Masking is not anonymisation.

The module audit trigger records only the row key, brand ID and `redacted: true`, never snapshots of names, contacts, staging values, file names, campaign names, field-history values or purposes. The protected access log records actor UUID, action, brand/member/batch IDs, row count, purpose and timestamp, **never the search text**. Field history holds old/new values in the protected module table. Error handling passes only registered error codes to the shared mapper; raw database errors and request data are not logged.

Demo staff/customer accounts can read masked data. Every processing RPC calls `private.idem_begin`, which refuses demo accounts. Search/view/masked-export logging is a no-op for demo users; reveal and full export are refused. There are no direct authenticated table write grants to bypass this rule.

## Tables

| Table | Purpose and relationships |
|---|---|
| `consumers` | Brand-scoped `M-000001` member numbers; nullable PII only for merged/erased records; first channel/type/campaign; creation/update times and source batch. Partial unique phone/email indexes; GIN name index; generated private name-matching keys. |
| `consumer_tags` | Brand-scoped campaign/tag name, kind and optional inclusive start/end dates. |
| `consumer_tag_links` | Unique member/campaign link with originating batch and tagged time. |
| `consumer_import_batches` | `CI-YYYYMMDD-NNNN`, brand, channel/type, optional note, filename/campaign, checking/ready/committed/discarded state, counts and actors. `occurred_at` is business time; `created_at` is administrative time. |
| `consumer_import_rows` | Batch + row number (1–20,000), raw/cleaned fields, issue codes, classification, candidates, decisions, duplicate root and committed member. |
| `consumer_changes` | Per-field old/new values, actor, time, originating batch and purpose. |
| `consumer_touches` | Every processed import/key-in/edit/merge, its channel/type/campaign, business timestamp, result and changed field names. |
| `consumer_access_log` | Append-only search/view/reveal/export/erase/purge records. UPDATE/DELETE trigger raises `IMMUTABLE_RECORD`. Admin sees all actors; staff sees its own records. Customers cannot read this table or its log RPCs. |
| `private.consumer_member_counters` | Per-brand transactional member counter, protected by the same brand advisory lock as processing. |

Composite FKs include `customer_id` so a tag, member, source batch, history row or journey cannot belong to a different brand. Actor UUIDs remain historical identifiers when an account is removed. Every FK has a supporting index. Counters use transactional rows rather than sequences, so rollback does not consume member numbers.

Channels: Online = `line_oa`, `website`, `online_campaign`; Offline = `offline_activation`, `ces`, `key_in`; `other` can use either type and an optional description. A campaign is a dated tag, separate from the channel.

## Cleaning and matching

SQL `private.consumer_clean` is authoritative; `features/consumers/cleaning.ts` mirrors it for preview. Unit tests read the **same JSON case table embedded in SQL test 600**. Names collapse whitespace and remove a leading supported Thai/English title. Empty names produce `name_missing`; names over 200 characters produce `name_too_long` and are invalid. Phones retain digits, convert `66` to `0`, and accept Thai mobiles (10 digits, 06/08/09) or landlines (9 digits, 02–07). A nonempty invalid phone is dropped with `phone_invalid`; blank contacts are empty. Emails trim/lowercase and require a single `@`, a dotted domain and no internal whitespace; invalid ones produce `email_invalid`. A name plus at least one valid contact is required.

Within one brand's active members:

1. An equal phone or email identifies a candidate. Equal keys pointing to the same member are an update.
2. Two keys pointing to different members, or one candidate with name similarity below 0.3, require review.
3. No equal key creates a new member. Name similarity at least 0.8 adds `similar_name`, without automatically joining identities.
4. Valid later file rows sharing an earlier phone/email attach to the earliest valid result. Invalid rows do not claim a duplicate key. Duplicate roots are resolved before commit; skipped roots also skip their duplicates.

Example: an incoming phone belongs to M-000001, while its email belongs to M-000002. Staff must decide. Merging the **incoming row** into M-000001 retains contacts owned by another existing member instead of stealing them. Merging the two existing identities is the separate `consumer_merge` action. Creating a new identity uses only unclaimed contacts; if neither remains, staff must merge or skip.

On import, existing names stay unless empty; valid different contacts replace old contacts and write history. File duplicates fill blanks without overwriting the earliest row's chosen contact. Manual edits may change the name and clear one contact while retaining another valid contact. Campaign links on key-in/edit are additive so existing campaign membership is preserved.

Checking is set-based: clean once, window duplicate keys, indexed equal-contact joins, then exact indexed similarity candidates. The name-key index filters candidate sets; **the final pg_trgm similarity check always decides**, so hash collisions only add candidates. SQL boundary tests verify that accepted near-matching names are retained. Performance test 601 uses 145,000 generated existing members and 20,000 incoming rows (18,000 updates + 2,000 new) in a rollback transaction, EXPLAIN ANALYZE, with a fixed 15,000 ms bound. The handoff records its actual result.

## RPC surface

All module RPCs deny `anon`. Staff processing checks brand scope and the access flag; read RPCs derive a customer's brand from the session when `p_customer_id` is null. A customer's non-null brand parameter is refused.

| RPC | Main contract |
|---|---|
| `consumer_capabilities()` | Signed-in capability/feature booleans. |
| `set_consumer_access(user,allowed,key)` | Admin only; staff target only; idempotent. |
| `consumer_tag_save(customer,id,name,kind,starts,ends,key)` | Create/rename/date an own-brand campaign. |
| `consumer_tags_list(customer)` | Scoped campaign options. |
| `consumer_import_start(customer,type,channel,note,file,tag,key,occurred_at?)` | Start a checking batch. Optional business time supports historical imports/seeding; future time is refused. |
| `consumer_import_add_rows(batch,rows,key)` | 1–2,000 validated rows per call; max row number 20,000; checking state only. |
| `consumer_import_check(batch,key)` | Re-clean and match; counts and ready state. |
| `consumer_import_detail(batch,match?,after?,limit?)` | Masked, keyset-paginated checking results, up to 200 rows. |
| `consumer_import_decide(batch,row,decision,consumer,key)` | Review decision: create_new / merge / skip. |
| `consumer_import_commit(batch,key)` | Re-check under the brand lock, invalidate changed candidates, refuse unresolved review; all-or-nothing commit and touches/history. |
| `consumer_import_discard(batch,key)` | Clear raw values and close a pending batch. |
| `consumer_upsert(customer,id,name,phone,email,tags,purpose,key,type?,channel?)` | Key-in/edit through the same cleaning and uniqueness rules. |
| `consumer_merge(keep,merge,purpose,key)` | Same-brand active identities; deterministic locks; retain keeper's first channel/creation date; move tags, touches, history and merge children. |
| `consumer_duplicate_candidates(customer,limit)` | Masked phone-only/email-only name-similar pairs, up to 200. |
| `consumer_search(customer,text,tag,channel,cursor,limit,from?,to?)` | Masked members; search by number/phone/email; no name search; logs count only. |
| `consumer_get(id)` / `consumer_reveal(id,purpose)` | Masked / explicit full detail, touches and per-field history; view/reveal log. |
| `consumer_report(customer,from,to,channel?,tag?)` | Summary, first channels, monthly new members, campaigns, batches, issues, monthly processing and tags. |
| `consumer_export(customer,tag,channel,from,to,purpose,reveal?)` | Masked/full workbook payload; 50,000-member and 50,000-touch caps; full export logs both reveal and export. |
| `consumer_access_logs(customer,limit)` | Latest 1–200 own-user / admin-all-user records. |
| `consumer_access_log_export(customer,purpose)` | Staff/admin-only log export, up to 50,000 records, with its own export log. |
| `consumer_erase(id,purpose,key)` | Remove canonical/merged identity PII, matching staging values, and history values/purposes; preserve field names, dates, counts and immutable access records. |
| `consumer_purge_customer(customer,confirm_code,purpose,key)` | Admin only; exact brand code; erase all brand PII/history/staging, discard pending batches, preserve counts and access records. |

Idempotency keys are required on **all processing writes**, including add-rows/check. The shared store retains only a SHA-256 request hash and non-PII response (IDs/counts/status), not input fields. Clients retain the same key for retries of the same payload and disable mutating buttons while pending. Logs follow the project's logging-RPC exception, including demo no-op handling.

New registered Thai errors: `CONSUMER_BATCH_CLOSED`, `CONSUMER_REVIEW_PENDING`, `CONSUMER_DUPLICATE`, `CONSUMER_CONFIRM_REQUIRED`, `CONSUMER_EXPORT_LIMIT`. Existing `FORBIDDEN`, `FEATURE_DISABLED`, `VALIDATION_FAILED`, `NOT_FOUND`, `IDEMPOTENCY_CONFLICT`, `DEMO_READ_ONLY`, and `IMMUTABLE_RECORD` retain their contracts. No consumer values appear in error details.

## Reports, exports and screens

All periods are inclusive Bangkok business dates, converted to `[from 00:00, to+1 00:00)` timestamptz. Maximum range is 366 days. Active totals are accumulated through `to`; new-member counts/list exports use the join date within the selected period. Processing uses batch `occurred_at` and key-in touch time. Channel filters select members with any touch in that channel, while distribution groups their **first** channel. Campaign filters select linked members and batches in that campaign. These denominators can differ and are intentional.

Updated counts use matched update rows plus key-in edits. Duplicate counts use committed file duplicates, explicit review merges and manual identity merges; skipped/invalid rows do not count as merged. Valid percentage is `(received-invalid)/received`, including resolved and skipped review rows as structurally valid input. Zero denominators yield zero/empty rather than a fabricated percentage. Monthly processing includes key-in added/edited even in months without import batches.

`/consumers` has the approved two tabs, five KPIs, first-channel bars, Online/Offline donut, monthly stacked bars, campaign totals, masked members and journey panel. Staff also have `/import`, `/tags`, `/duplicates`, `/reports`, `/logs`, and `/[id]` under it. `/portal/consumers` and `/portal/consumers/[id]` reuse the same read screens without staff processing controls or a brand parameter. Existing Inter/Sarabun fonts and DESIGN v2.2 tokens/components are preserved.

Excel uses exactly these five sheets: **สรุปตามช่องทาง, แยกตามแคมเปญ, สมาชิกใหม่รายเดือน, รายชื่อสมาชิก, เส้นทางสมาชิก**. Processing and batch-quality tables follow the campaign section. Totals and percentages are Excel formulas, numeric inputs remain numeric, text passes through the shared `escapeCell`, headings freeze at row 5, and Excel recalculates formulas on open. A separate reasoned log export is available to staff/admin. Exported member cohorts use date/channel/campaign filters, not the list's search text. ISO timestamps are exported; screens format dates in Thai/Bangkok.

Upload accepts the existing .xlsx/.csv reader (5 MB) through a dedicated POST endpoint. Only the integer column mapping is kept in localStorage, keyed by brand/channel: never file contents, names, phone, email, searches or purposes. Chunks contain at most 2,000 rows and a bounded encoded body size. Mapping preview and checking results are masked. Candidate detail links support reasoned full reveals before deciding. Raw input is cleared at commit/discard; cleaned staging remains for processing quality/history until erase/purge, as specified.

`seed:consumers` refuses any project except the exact dev ref, is repeat-safe via its seed marker, refuses pre-existing unmarked consumer data, and uses real tag/import/check/decide/commit RPCs. All names/contacts are invented, emails use example.com, phone values use the requested 080 test range. It creates 2,000 members in nine January–September 2026 batches, all channels, seven campaigns, invalid/file-duplicate/review rows and repeated cross-channel journeys. No existing consumer/customer profile data is edited.

## Verification and limits

See `docs/consumer-db-handoff.md` for exact command results, migration/commit IDs, performance measurement, screenshot comparison and outstanding checks. SQL fixtures roll back. E2E data uses explicitly named E2E brands/users and is removed by guarded teardown. The 72-hour incident-response workflow (FR-146), scheduled contract-retention automation, direct website/LINE connectors and address cleaning are not included in this prompt's member/contact scope.
