# Simple flow: database contracts

For the screens of the simple SKU-centred stock flow. Everything here is applied to the dev database
(migrations `20261014100001` to `20261014110001`) and typed in `src/types/database.ts`.

Conventions (as everywhere): every function is called with the user's own client (RLS applies);
errors come back as a Postgres error whose `message` is the error code and whose `details` holds an
optional context string; every error code is registered in `src/lib/errors.ts` with a Thai message.
Every mutating function takes `p_idempotency_key uuid`: create it once when the form starts and send
the same key on a retry (the answer of the first call is returned, a different request with the same
key gives `IDEMPOTENCY_CONFLICT`). Quantities are integers in the base unit unless a `uom` is given.
No function in this document returns money.

## Shipment statuses

`delivery_status` on `outbound_issues`:

| value       | Thai    | meaning                                                              |
| ----------- | ------- | -------------------------------------------------------------------- |
| `pending`   | รอส่ง   | goods are out of stock, no carrier or tracking number yet            |
| `shipped`   | ส่งแล้ว | carrier and tracking number set                                      |
| `delivered` | ถึงแล้ว | delivered (`delivered_at` set)                                       |
| `returned`  | ตีกลับ  | came back (needs a note); the stock is NOT put back (use receiving)  |
| `cancelled` | ยกเลิก  | cancelled while pending; the stock went back where it came from      |

Transitions:

```
pending   -> shipped    set_shipment_tracking
pending   -> cancelled  cancel_shipment
shipped   -> shipped    set_shipment_tracking (correct the carrier / tracking number)
shipped   -> delivered | returned     set_shipment_status
delivered -> returned                 set_shipment_status
delivered | returned -> shipped       set_shipment_status (undo, only on the Bangkok day it was set)
```

Stock is deducted when the shipment is created (`ship_out`, `import_shipments`), so at `pending`.
A shipment is an `outbound_issues` row with a recipient. Older issues (no recipient) are not shipments:
they are not listed and the shipment functions answer `NOT_FOUND` for them. The issue is closed at once
(`status = 'closed'`), `delivered_date` is today (Bangkok) and `delivery_doc_no` is the tracking number,
or the issue number while there is none.

## Feature switches

`app_settings` keys (boolean, `feature_` prefix). Dev database values now:

| key                         | dev | what it controls                                                                                 |
| --------------------------- | --- | ------------------------------------------------------------------------------------------------ |
| `feature_lots`              | on  | lots and BBD                                                                                     |
| `feature_portal`            | on  | brand-owner portal                                                                               |
| `feature_serials`           | off | serial numbers                                                                                   |
| `feature_invoice_receiving` | off | receiving by invoice                                                                             |
| `feature_orders`            | off | `create_order`, `import_orders`, `pick_item`, `unpick_item`, `mark_packed`, `mark_shipped`, `cancel_order` |
| `feature_counts`            | off | `create_stock_count`, `submit_count_line`, `submit_stock_count`, `approve_stock_count`           |
| `feature_billing`           | off | `generate_invoice_draft`, `finalize_invoice`, `void_invoice`, `add_invoice_adjustment`, `remove_invoice_adjustment`, `save_rate_card` |
| `feature_pack_sizes`        | off | creating or changing a pack size (`product_uoms` insert / update, so also quick create and import) and any quantity or price typed in a pack unit (`uom` other than the base unit) |
| `feature_advanced_tools`    | off | "เครื่องมือเพิ่มเติมของคลัง": `transfer_stock`, `import_stock`, `revalue_cost_pool`, `report_client_stock`, `report_client_movements`, `report_sales_by_product`, `report_sales_daily`, `report_value_by_activity`, `report_value_by_activity_documents`, `report_loss_value`, `report_aging`, `report_aging_summary`, `report_expiring`, and insert / update of `warehouses` and `locations` by a signed-in user (trigger) |

With a switch off these functions raise `FEATURE_DISABLED` (the check is their first statement).
Existing data is kept. The five new switches have no `FEATURE_IN_USE` guard. The shipment functions
do not depend on any switch. A missing setting row counts as ON (`private.feature_enabled`); the
migration inserts the four rows as off.

`public.app_features()` (any signed-in user) returns:

```json
{
  "lots": true, "serials": false, "invoice_receiving": false, "portal": true,
  "orders": false, "counts": false, "billing": false, "pack_sizes": false,
  "advanced_tools": false
}
```

`src/lib/features.ts` (`Features`, `FEATURE_DEFINITIONS`, `parseFeatures`) knows all nine keys.

## ship_out (staff)

```
public.ship_out(
  p_customer_id uuid, p_warehouse_id uuid, p_recipient jsonb, p_carrier text, p_tracking text,
  p_lines jsonb, p_note text, p_idempotency_key uuid, p_activity_ref text default null) returns jsonb
```

- `p_recipient`: `{ "name": text (required, 1-200), "phone": text (<= 30), "address": text (required, 1-500), "postcode": text (<= 10) }`
- `p_carrier`: free text up to 60 characters, or null. The carrier codes of `src/lib/carriers.ts` (`FLASH`, `KERRY`, ...) are the expected values.
- `p_tracking`: null, or letters, digits and dashes, 3 to 40 characters (stored in upper case).
- `p_lines`: 1 to 100 of `{ "product_id": uuid, "qty": integer >= 1, "uom"?: text, "allocations"?: [{location_id, lot_id, qty}], "override_reason"?: text }`.
  Without `allocations` the server picks by FEFO. The same product may appear on several lines. Serial products are not supported here.
- `p_note`: up to 1000 characters.
- `p_activity_ref`: optional activity/campaign, trimmed; empty becomes null; at most 200 characters
  (`VALIDATION_FAILED`, detail `activity_ref`). Part of the idempotency fingerprint. The old
  eight-argument signature is dropped; omitting the last argument still works through its default.
  Null activity retains the pre-migration fingerprint so an earlier request can still be retried.
- Status: `shipped` when `p_carrier` AND `p_tracking` are both given, otherwise `pending`.

Returns:

```json
{
  "issue_id": "uuid", "issue_no": "GI-20261014-0001",
  "lines": [ { "index": 1, "product_id": "uuid", "sku": "text", "qty_ea": 8, "override": false,
               "allocations": [ { "movement_id": 1, "location_id": "uuid", "lot_id": "uuid|null", "qty": 5, "balance_after": 0 } ] } ]
}
```

All lines run in one transaction through `issue_stock` (FEFO, expired lots refused unless an admin
with aal2 gives a reason, reservations of open orders respected, FEFO override needs a reason of 5+
characters). Any error rolls everything back. Locks are taken in the global order (reservation locks by
product id, then stock rows by product, location, lot).

Errors: `FORBIDDEN` (not staff), `VALIDATION_FAILED` (detail names the field, e.g. `line 2: qty`),
`NOT_FOUND` (customer, warehouse, product; detail says which), `CUSTOMER_INACTIVE`, `WAREHOUSE_INACTIVE`,
`WRONG_CUSTOMER` (a product of another customer; detail = SKU), `INSUFFICIENT_STOCK` (detail JSON
`{product_id, requested, on_hand}`), `INSUFFICIENT_AVAILABLE` (open orders hold the rest; detail JSON list
of `{sku, requested, available}`), `LOT_EXPIRED`, `FEFO_OVERRIDE_REASON_REQUIRED`, `ALLOCATION_MISMATCH`,
`UOM_NOT_FOUND`, `INVALID_QUANTITY`, `FEATURE_DISABLED` (a pack unit while `feature_pack_sizes` is off),
`IDEMPOTENCY_CONFLICT`.

## set_shipment_tracking (staff)

```
public.set_shipment_tracking(p_issue_id uuid, p_carrier text, p_tracking text, p_idempotency_key uuid) returns jsonb
```

Both carrier and tracking number are required (same format as `ship_out`). `pending` becomes `shipped`;
on a `shipped` shipment it corrects them. `delivery_doc_no` becomes the tracking number.
Returns `{ issue_id, issue_no, delivery_status: "shipped", carrier, carrier_tracking_no }`.
Errors: `FORBIDDEN`, `VALIDATION_FAILED`, `NOT_FOUND` (also for an issue that is not a shipment),
`SHIPMENT_INVALID_TRANSITION` (delivered, returned or cancelled), `IDEMPOTENCY_CONFLICT`.

## cancel_shipment (staff)

```
public.cancel_shipment(p_issue_id uuid, p_reason text, p_idempotency_key uuid) returns jsonb
```

Only while `pending`; the reason needs 5 or more characters (max 500). For every movement of the
shipment one positive movement of type **`unpick`** (reference type `outbound_issue`, reference id = the
issue) puts the units back into the SAME location and lot, at the price of the original movement. The
`unpick` type was chosen because it already means "goods come back to where they were taken" for
orders, so the ledger, the cost pools (a positive movement is valued at the pool cost) and the sales
and dashboard reports (an unpick takes the sale back) need no change. The shipment becomes `cancelled`
with `status_note = reason`.
Returns `{ issue_id, issue_no, delivery_status: "cancelled", qty_returned_ea }`.
Errors: `FORBIDDEN`, `REASON_REQUIRED`, `VALIDATION_FAILED`, `NOT_FOUND`, `SHIPMENT_NOT_PENDING`
(detail = current status), `PRODUCT_INACTIVE` / `LOCATION_INACTIVE` (a product or location was switched
off since), `IDEMPOTENCY_CONFLICT`.

## set_shipment_status (staff)

```
public.set_shipment_status(p_issue_id uuid, p_status text, p_note text, p_idempotency_key uuid) returns jsonb
```

`p_status` is `shipped` (undo only), `delivered` or `returned`. See the transitions above. `returned`
needs `p_note` of 5+ characters (max 500). `delivered` sets `delivered_at`; undo clears it. The change
is audited by the audit trigger of `outbound_issues` (old and new row in `audit_log`).
Returns `{ issue_id, issue_no, delivery_status, delivered_at, status_note }`.
Errors: `FORBIDDEN`, `VALIDATION_FAILED`, `NOT_FOUND`, `SHIPMENT_INVALID_TRANSITION` (includes
`pending` and `cancelled`, and a repeat of the same status), `SHIPMENT_UNDO_EXPIRED` (undo on a later day),
`REASON_REQUIRED`, `IDEMPOTENCY_CONFLICT`.

## import_shipments (staff)

```
public.import_shipments(p_customer_id uuid, p_warehouse_id uuid, p_rows jsonb, p_idempotency_key uuid) returns jsonb
```

`p_rows`: 1 to 2000 of `{ "ref"?: text (<= 60), "name": text, "phone"?: text, "address": text,
"postcode"?: text, "sku": text, "qty": integer >= 1 (base unit), "note"?: text (<= 500), "activity"?: text (<= 200) }`.

- Rows with the same `ref` are ONE shipment with several lines; all rows of a ref must name the same
  recipient (name, address, phone, postcode). Rows without a `ref` that have the same `name` and
  `address` and activity are grouped into one shipment. A reference must have the same normalised
  activity on every row, otherwise `VALIDATION_FAILED` with `row N: ref <ref> has two different activities`.
  Shipments are created in the order of their first row.
- The SKU is looked up within the customer (exact match). The shipment note is `ref: <ref>` followed by
  the distinct row notes joined with `; `.
- Every shipment is `pending` (no carrier, no tracking number); stock is deducted by FEFO with the
  same rules and lock order as `ship_out`. All or nothing; the stock is checked across the whole file.
- A "row N" in an error is the position in `p_rows`, counting from 1. The screen maps it to the file line.

Returns `{ "count": 3, "shipments": [ { "ref": "R1"|null, "issue_id": "uuid", "issue_no": "GI-...", "rows": [1, 2] } ] }`.

Errors (detail starts with `row N: ` where it belongs): `FORBIDDEN`, `VALIDATION_FAILED`
(`row 3: name is required...`, `row 2: qty must be a whole number of at least 1`, a ref with two
different recipients, more than 2000 rows), `SKU_NOT_FOUND` (`row 2: <sku>`), `INSUFFICIENT_STOCK`
(`row 3: <sku> needs 6, in stock 5`: the first row where the running total of a SKU passes what FEFO can
take; expired lots do not count), `INSUFFICIENT_AVAILABLE` (open orders hold stock; no row number),
`NOT_FOUND`, `CUSTOMER_INACTIVE`, `WAREHOUSE_INACTIVE`, `IDEMPOTENCY_CONFLICT`.

### Upload template (no customer file format yet)

A sheet with a header row and these columns (the screen maps them to the JSON keys):

| column (Thai)  | JSON key   | required |
| -------------- | ---------- | -------- |
| เลขอ้างอิง      | `ref`      | no       |
| ชื่อผู้รับ      | `name`     | yes      |
| เบอร์โทร       | `phone`    | no       |
| ที่อยู่         | `address`  | yes      |
| รหัสไปรษณีย์    | `postcode` | no       |
| รหัสสินค้า      | `sku`      | yes      |
| จำนวน          | `qty`      | yes      |
| หมายเหตุ       | `note`     | no       |
| กิจกรรม        | `activity` | no       |

## portal_shipments (customers only)

```
public.portal_shipments(p_from date default null, p_to date default null, p_search text default null,
                        p_cursor text default null, p_limit integer default 50)
returns table (sort_key text, issue_no text, created_at timestamptz, recipient_name text,
               recipient_phone text, recipient_address text, recipient_postcode text, carrier text, carrier_tracking_no text,
               delivery_status text, delivered_at timestamptz, items jsonb, activity_ref text, proof_count integer)
```

The caller's own shipments (the customer comes from the session), newest first, all five statuses.
`items` = `[{ "sku": text, "name": text, "qty_ea": integer }]` (quantities taken out; a cancelled shipment
shows the original quantities). The recipient phone number is included (owner decision 2026-10-15); still no money and no internal id: `issue_no` identifies a row.
`p_from` / `p_to` are Bangkok dates on the creation time. `p_search` (<= 100 characters) matches issue
number, recipient name, tracking number, activity, SKU or product name. Pagination is keyset: pass the `sort_key`
of the last row as `p_cursor`; `p_limit` 1 to 200.
Errors: `FORBIDDEN` (anyone who is not a customer; anon has no execute right), `VALIDATION_FAILED`.

## shipments_list (staff)

```
public.shipments_list(p_customer_id uuid default null, p_status text default null, p_carrier text default null,
                      p_search text default null, p_from date default null, p_to date default null,
                      p_cursor text default null, p_limit integer default 50)
returns table (sort_key text, issue_id uuid, issue_no text, created_at timestamptz, customer_id uuid,
               customer_code text, customer_name text, recipient_name text, recipient_phone text,
               recipient_address text, recipient_postcode text, carrier text, carrier_tracking_no text,
               delivery_status text, delivered_at timestamptz, status_note text, status_changed_at timestamptz,
               items jsonb, activity_ref text, proof_count integer)
```

Same rules and shape as `portal_shipments` plus the issue id (the argument of the three status
functions), the customer, the phone, the note of the last status change. `p_status` is one of the five
statuses (else `VALIDATION_FAILED`); `p_carrier` matches case-insensitively. Errors: `FORBIDDEN`, `VALIDATION_FAILED`.

## Shipment activity and delivery proofs (2026-10-19)

Migrations: `20261019090001_report_gaps.sql`, `20261019090002_report_reader_guards.sql`,
`20261019090003_portal_report_without_feature_gate.sql`.

`set_shipment_activity(p_issue_id uuid, p_activity_ref text, p_idempotency_key uuid) returns jsonb`:
staff only, any shipment status except cancelled (`SHIPMENT_INVALID_TRANSITION`). Trimmed activity,
null/blank clears it, max 200 characters. Returns `{issue_id, issue_no, activity_ref}`. Unknown or
non-shipment issue: `NOT_FOUND`; invalid length: `VALIDATION_FAILED`; retries use the usual idempotency rules.

`shipment_proofs` holds `id uuid`, `issue_id uuid` (FK to outbound_issues), `customer_id uuid`
(FK to customers, copied from the shipment), unique `file_key text`, `content_type text`,
`size_bytes integer`, nullable `note text` (max 200), `created_at timestamptz default now()` and
`created_by uuid default auth.uid()`. Required fields are not null. The key matches
`^shipments/[0-9a-f-]{36}/[0-9a-f-]{36}\.(webp|jpg|pdf)$`; size is 1–5 MiB; MIME types are WebP,
JPEG or PDF. Indexes on issue_id and customer_id; RLS and audit trigger in the table's migration.
Staff/admin may read; a customer reads only its own customer_id; anon has no grants. Authenticated
users have no direct insert/update/delete grants. No stock records are changed by proof operations.

- `add_shipment_proof(p_issue_id uuid, p_file_key text, p_content_type text, p_size_bytes integer,
  p_note text, p_idempotency_key uuid) returns jsonb`: staff only; locks the shipment so concurrent
  uploads cannot exceed five; refuses non-shipments (`NOT_FOUND`), cancelled shipments
  (`SHIPMENT_INVALID_TRANSITION`), wrong folder/type/extension/size/note (`VALIDATION_FAILED`).
  Sixth file: `PROOF_LIMIT` — `แนบหลักฐานได้สูงสุด 5 ไฟล์ต่อรายการส่ง`.
  Returns `{proof_id, issue_id, file_key}`.
- `remove_shipment_proof(p_proof_id uuid, p_idempotency_key uuid) returns jsonb`: staff only,
  including proofs on cancelled shipments; unknown id `NOT_FOUND`. Returns `{proof_id, file_key}`.
  Both mutations check caller ownership of idempotency keys and support replay/conflict detection.

Routes (one authenticated GET route shared by staff and portal):

- `POST /api/shipments/[id]/proofs`: staff multipart `file`, optional `note`, UUID `idempotencyKey`.
  Server checks size, declared MIME and magic bytes (PDF starts `%PDF-`, JPEG/WebP as product photos).
  Browser compresses images to at most 1600 pixels; PDF remains unchanged. Upload R2 then add RPC;
  RPC failure deletes the unreferenced object. If reference verification itself fails, retain the
  object rather than risk deleting a successful upload. Object UUID is derived from a random
  request UUID plus content and note, so identical retries cannot overwrite it with different data.
- `DELETE /api/shipments/[id]/proofs/[proofId]`: staff; UUID `Idempotency-Key` header; remove RPC
  first, then R2 deletion. Reusing the same key retries R2 deletion if it failed after the DB commit.
- `GET /api/shipments/[id]/proofs/[proofId]`: active staff/admin or owning customer only. Uses the
  caller's own client and RLS, then 307 redirects to a private one-hour presigned URL. No-store;
  anonymous 401; wrong customer/wrong shipment/missing proof 404. No separate portal API needed.
- Portal proof page: `/portal/shipments/[issueNo]`; resolves the issue number with user RLS. Read only.

The public `/track` lookup and its response are unchanged and contain none of these new fields.

## Combined allocation report

The portal allocation report checks the active customer directly, independently of feature switches.
Other portal RPCs retain their existing `feature_portal` gate. The SQL regression covers both new
reports with portal, advanced tools and optional workflow switches off; lot/serial stock invariants
are retained because those switches cannot be disabled while stock uses them.

`report_shipment_lines(p_customer_id uuid default null, p_from date default null, p_to date default null,
p_status text default null, p_search text default null, p_cursor text default null, p_limit integer default 200)`:
staff only. `portal_shipment_lines(p_from, p_to, p_status, p_search, p_cursor, p_limit)` has the same defaults,
requires an active customer and derives its customer id from the session. The staff report needs no
feature switch; the portal report follows `feature_portal` like every other portal function
(`FEATURE_DISABLED` when it is off; migration `20261019090004`).

Exact staff columns, in order: `sort_key, issue_no, shipped_date, delivery_status, delivered_at, carrier,
carrier_tracking_no, delivery_doc_no, recipient_name, recipient_phone, recipient_address, recipient_postcode,
activity_ref, customer_code, sku, product_name, product_description, lot_no, expiry_date, received_date,
qty_ea, proof_count, note`. The portal omits customer_code. No money fields in either function.

One row is one negative issue movement, including separate locations/allocations of the same lot.
`shipped_date` is the Bangkok date of shipment creation. Date filters apply to creation timestamps
using Bangkok midnight boundaries. Default excludes cancelled; explicit cancelled includes them.
`received_date` is the earliest receipt business date for BOTH product and lot, joined through
positive receive/import movements referencing inbound_receipt/stock_import documents. Null for
untracked lots or absent receipt provenance; no per-unit FIFO provenance is inferred.

Search matches shipment number, activity, recipient, tracking, SKU, name, description or lot.
Limits 1–200. Cursor order is creation timestamp DESC, issue UUID DESC, movement id DESC;
the cursor encodes all three. Invalid filters/cursors: `VALIDATION_FAILED`; wrong role: `FORBIDDEN`.
Indexes cover shipment creation/customer and the negative allocation and positive receipt lookups.
`npx tsx scripts/check-shipment-lines-plan.ts` explains the actual SELECT on 5,000 invented shipments
and 10,000 allocations inside a rollback transaction; it asserts both ledger lookup indexes are used.

Pages: `/reports/shipment-lines`, `/portal/shipment-lines`. Exports:
`GET /api/reports/shipment-lines`, `GET /api/portal/shipment-lines`, with from/to/status/q and
staff-only customer filter. All rows paged by cursor, max 50,000; max range 366 inclusive days;
audited before download. Excel uses the column order above, including allocation key, Thai labels,
formula escaping and Christian-era dd/mm/yyyy dates; delivered_at becomes its Bangkok calendar date.
The screen hides the technical allocation key and shows 199 rows per page plus next-page navigation.

## Customers and the table

A customer can read its own rows of `outbound_issues` (RLS unchanged) including the recipient columns,
`status_note` and the carrier; it cannot write. The table has no money column. Customers should use
`portal_shipments`.

## Product photo

`products.image_key text null`, format `products/<36 hex or dash chars>/<36 hex or dash chars>.webp|.jpg`
(check constraint `products_image_key_format`). Staff write it with the normal product insert/update
(a bad format fails with SQLSTATE 23514, which `toActionError` maps to `VALIDATION_FAILED`). Customers can read it for
their own products (column grant). The stock and portal list functions do not return it: read it with
`from("products").select("id, sku, image_key").in("id", ids)` (or by SKU for the portal).

## Test pins

DB tests switch all five new switches on (end of `supabase/tests/_helpers.sql`); the E2E global setup
and the concurrency runner pin them through `PINNED_FEATURES` in `scripts/lib/app-settings.ts`; the seed and
demo scripts switch them on while they run and restore the owner's values.

## Carrier-ready: events, duplicate guard, tracking import (2026-10-20)

Migrations: `20261020090001_shipment_events.sql`, `20261020090002_tracking_guard_and_events.sql`,
`20261020090003_import_shipment_tracking.sql`, `20261020090004_shipment_search_phone.sql`.
SQL tests: `supabase/tests/560_carrier_ready.test.sql`. Prepared for a carrier API that does not exist yet;
`docs/carrier-integration.md` says how to add one.

### TRACKING_ALREADY_USED

`set_shipment_tracking`, `ship_out` (when a tracking number is given) and `import_shipment_tracking`
refuse a tracking number that another shipment already has, when that shipment is not `cancelled`
(a delivered or returned parcel keeps its number). Error `TRACKING_ALREADY_USED`, detail = the issue number of
the other shipment. A shipment may save its own number again. The number is compared in upper case. The check
takes an advisory lock on the number first, so two people saving the same number at once cannot both win. The
partial index `outbound_issues_live_tracking_idx` makes it fast. Signatures and answers are unchanged.
`import_shipments` makes only pending shipments, so it never sets a number.
`shipments_list` and `portal_shipments` also search the recipient phone.

### shipment_events

One row per thing that happened to a shipment. Written by the database functions, by the file import and by carrier
ingestion; never by a client.

| column        | note                                                                                              |
| ------------- | ------------------------------------------------------------------------------------------------- |
| `id`          | uuid                                                                                              |
| `issue_id`    | the shipment (`outbound_issues.id`)                                                               |
| `customer_id` | copied from the shipment (RLS)                                                                    |
| `occurred_at` | when it happened (the carrier's time for carrier events)                                          |
| `code`        | `created`, `shipped`, `in_transit`, `out_for_delivery`, `delivered`, `returned`, `cancelled`, `exception`, `note` |
| `source`      | `system` (backfill), `staff`, `import`, `carrier`                                                 |
| `carrier`     | carrier code or null                                                                              |
| `location`    | place text or null                                                                                |
| `message`     | text shown to people (Thai or English)                                                            |
| `raw`         | the carrier's payload. **Staff only, through `shipment_events_list`.** No client column grant     |
| `created_by`  | the user who caused it, null for system, carrier, backfill. **No client column grant**            |

Unique key (makes ingestion idempotent): `(issue_id, code, occurred_at, coalesce(message, ''))`. RLS: staff read all,
a customer reads own rows (`customer_id`); `authenticated` has `select` on every column except `raw` and
`created_by` and no write grant at all; anon nothing. Audit trigger on the table. Customers should use
`portal_shipment_events`.

Who writes which event (source `staff`, or `import` for the file imports; times use `clock_timestamp()`):

| function                  | events                                                                                         |
| ------------------------- | ---------------------------------------------------------------------------------------------- |
| `ship_out`                | `created`, and `shipped` (with the carrier) when carrier and tracking are given                |
| `import_shipments`        | `created` (source `import`)                                                                    |
| `set_shipment_tracking`   | `shipped` on a pending shipment; `note` "แก้เลขพัสดุ" when the carrier or number changed (nothing when unchanged) |
| `import_shipment_tracking`| the same two, source `import`                                                                  |
| `set_shipment_status`     | `delivered`, `returned`; the undo writes a `note`                                              |
| `cancel_shipment`         | `cancelled`                                                                                    |
| `ingest_carrier_events`   | whatever the carrier reports, source `carrier`                                                 |

The migration backfilled events for existing shipments from their fields: `created` (created_at), `shipped` (the
first audit-log time with a tracking number, else created_at), `delivered` (delivered_at), `returned` and
`cancelled` (status_changed_at), all with source `system`. Messages: สร้างรายการส่ง, ส่งให้ขนส่งแล้ว, ถึงผู้รับแล้ว,
พัสดุถูกส่งกลับ, ยกเลิกรายการส่ง. The returned reason and the cancel reason are NOT in the event message (they stay in
`status_note`, staff only).

### shipment_events_list (staff)

`public.shipment_events_list(p_issue_id uuid)` returns `id, occurred_at, code, source, carrier, location, message,
raw, created_at, created_by`, oldest first (ties in the order of the codes above). Errors: `FORBIDDEN`.

### portal_shipment_events (customers only)

`public.portal_shipment_events(p_issue_no text)` returns `occurred_at, code, carrier, location, message` of an own
shipment (the customer comes from the session; another customer's number gives no rows). No `raw`, no `source`, no
actor. Follows `feature_portal` like every portal function (`FORBIDDEN` for anyone who is not a customer).

### import_shipment_tracking (staff)

```
public.preview_shipment_tracking(p_rows jsonb) returns jsonb                       -- read only
public.import_shipment_tracking(p_rows jsonb, p_idempotency_key uuid) returns jsonb
```

`p_rows`: 1 to 2000 of `{ "issue_no": "GI-...", "carrier": text (<= 60), "tracking": text }`. Same rules as
`set_shipment_tracking` per row: carrier required, tracking 3 to 40 letters, digits and dashes (upper-cased), the
shipment must be `pending` or `shipped`, the number must not belong to another live shipment. In the file itself the
same shipment twice, or the same number on two shipments, is an error on the later row.

All or nothing. When **any** row is bad nothing is saved and the answer lists every row; when every row is good all
are saved. The answer (stored and replayable like every idempotent call):

```json
{ "applied": true, "count": 5, "errors": 0, "shipped": 3, "corrected": 1, "unchanged": 1,
  "rows": [ { "row": 1, "issue_no": "GI-...", "carrier": "FLASH", "tracking": "TH1",
              "status": "ok", "action": "shipped" },
            { "row": 2, "status": "error", "error": "TRACKING_ALREADY_USED", "detail": "GI-..." } ] }
```

`applied: false` carries `errors > 0` and no `shipped/corrected/unchanged`. Row errors use the codes `VALIDATION_FAILED`
(`issue_no`, `carrier ...`, `tracking number ...`, `issue_no is repeated in the file`), `NOT_FOUND`,
`SHIPMENT_INVALID_TRANSITION` (detail `delivered -> shipped`, also returned and cancelled), `TRACKING_ALREADY_USED`.
`action`: `shipped` (a pending shipment gets its number), `corrected` (the number or carrier changed), `unchanged`.
Locks are taken in a fixed order (tracking numbers, then shipments by id). Errors of the call itself: `FORBIDDEN`,
`VALIDATION_FAILED` (not 1 to 2000 rows), `IDEMPOTENCY_CONFLICT`, `DEMO_READ_ONLY`.
`preview_shipment_tracking` gives the same answer with `applied: false` and writes nothing.

The screen (`/shipments/import-tracking`) reads an .xlsx or .csv with the columns เลขที่รายการ (required),
ขนส่ง (a code such as FLASH or a name such as "แฟลช", "Kerry", "ไปรษณีย์ไทย"; may be empty when a default carrier is
chosen on the screen) and เลขพัสดุ (required); a template is downloadable. Routes:
`POST /api/shipments/import-tracking/preview`, `.../commit`, `GET .../template`.

### ingest_carrier_events (service role only)

```
public.ingest_carrier_events(p_events jsonb) returns jsonb
```

**Executable by `service_role` only** (revoked from `public`, `anon`, `authenticated`; a second guard raises
`FORBIDDEN` when the token has a user id). `p_events`: at most 5000 of
`{ carrier, tracking_no, occurred_at, code, message?, location?, raw? }`, where `code` is one of `shipped`, `in_transit`,
`out_for_delivery`, `delivered`, `returned`, `exception`, `note` (`created` and `cancelled` are ours alone).

Each event is matched by carrier + tracking number (case-insensitive) to a shipment that is `shipped`, `delivered`
or `returned`; a pending or cancelled shipment is never matched. It is stored once (the unique key above), and moves
`delivery_status` forward only:

```
shipped             -> delivered   on "delivered"  (delivered_at = the event time, not later than now)
shipped / delivered -> returned    on "returned"   (status_note = the message, or "ขนส่งแจ้งตีกลับ")
```

Everything else (a late "in transit", a "delivered" after a return, a repeat) only adds history. A bad event does not
stop the batch. The answer: `{ received, inserted, duplicates, unmatched, invalid, delivered, returned }`.
`src/features/carriers/events.ts` (`nextDeliveryStatus`) is the same rule in TypeScript.

### Polling route

`POST /api/carriers/poll`, header `Authorization: Bearer <CRON_SECRET>`. `CRON_SECRET` unset: 404. Wrong token: 401.
For every registered provider (`src/features/carriers/providers`, empty today) it reads the `shipped` shipments of that
carrier, asks `track()`, and sends the events to `ingest_carrier_events` with the secret-key client. No providers:
`{ "providers": 0 }`.
