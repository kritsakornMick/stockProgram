# Carrier integration (Thai Post, the counter program, any carrier)

Status 2026-10-20: **stage A is built, no carrier API is connected.** The shop prints labels with a separate counter
program and staff tie each label's tracking number to a shipment by scanning (`/shipments/scan`) or by importing a file
(`/shipments/import-tracking`). The database, the event history and a polling route are ready, so a carrier API can be
added later by writing one file. Contracts of the database parts: `docs/simple-flow-contracts.md`, section
"Carrier-ready".

## How the pieces fit

```
carrier API / webhook  ->  CarrierProvider.track()  ->  POST /api/carriers/poll  ->  ingest_carrier_events (service role)
                                                                                       |-> shipment_events (history)
                                                                                       `-> delivery_status moves forward
staff / file import    ->  set_shipment_tracking, import_shipment_tracking, set_shipment_status, ...  -> shipment_events
```

- `shipment_events` is the history of a parcel. The staff detail page and the customer portal draw their timelines from it.
- `ingest_carrier_events(p_events jsonb)` is the only door for carrier data. Only the **service role** may call it.
- `src/features/carriers/providers/types.ts` has the `CarrierProvider` interface. The registry
  (`src/features/carriers/providers/index.ts`) is **empty**; the `fake` provider (`fake.ts`) is for tests only.

## Add a provider (about one hour of work once the carrier gives the API)

1. Create `src/features/carriers/providers/<carrier>.ts` exporting a `CarrierProvider`:

   ```ts
   export const thaiPost: CarrierProvider = {
     code: "THAIPOST",                 // one of src/lib/carriers.ts, the same code outbound_issues.carrier stores
     label: "ไปรษณีย์ไทย",
     maxBatch: 50,                     // tracking numbers per track() call (the carrier's limit)
     async track(trackingNos) {
       // call the API, then return one CarrierEvent per status the carrier reports
       return events.map((e) => ({
         trackingNo: e.barcode,
         occurredAt: new Date(e.statusDate).toISOString(),   // ISO 8601 WITH a time zone
         code: mapStatus(e.statusCode),                       // OUR codes, see the table below
         message: e.statusDescription,                        // shown to staff and customers
         location: e.location,                                // optional, shown too
         raw: e,                                              // the carrier's payload: staff only, never customers
       }));
     },
     // createShipment is optional: only if the carrier can book a parcel and return a label.
   };
   ```

2. Register it in `src/features/carriers/providers/index.ts`: `carrierProviders.register(thaiPost);`
3. Put the carrier's secrets in `.env.local` and in `src/lib/env.ts` / `env.server.ts` (server only, never `NEXT_PUBLIC_`),
   and in `.env.example` with a comment. A provider reads them from `serverEnv`.
4. Write a unit test with recorded sample responses (no network): the mapping of every carrier status to our codes.
5. Set `CRON_SECRET` (see below) and call the polling route from a scheduler.

Events must carry a stable `occurredAt` and `message`: they are stored once under the key
`(shipment, code, occurredAt, message)`, so the same event polled twice is harmless. If the carrier has no event id and
changes the wording of a status, the same event would be stored twice; map to a fixed Thai `message` per carrier status.

## How carrier statuses map to ours

`CarrierEvent.code` is one of:

| code               | meaning                       | moves `delivery_status`?                  |
| ------------------ | ----------------------------- | ----------------------------------------- |
| `shipped`          | carrier picked the parcel up  | no (the parcel is already `shipped`)      |
| `in_transit`       | moving between hubs           | no                                        |
| `out_for_delivery` | with the courier for delivery | no                                        |
| `delivered`        | handed to the receiver        | `shipped` becomes `delivered`, sets `delivered_at` |
| `returned`         | coming back to the sender     | `shipped` or `delivered` becomes `returned` |
| `exception`        | a problem (refused, address, damaged) | no, shown in red on the timeline  |
| `note`             | anything else worth showing   | no                                        |

`created` and `cancelled` are ours alone and are refused from a carrier. The database never moves a status backwards, never
touches `pending` or `cancelled`, and keeps a late or repeated event as history only. `returned` ends the story: a
`delivered` that arrives after it is kept as history and does not bring the parcel back. A parcel that a person marked
delivered or returned by hand is treated the same way, and the undo button still works on the Bangkok day it was set.
The rule in code: `nextDeliveryStatus` in `src/features/carriers/events.ts`.

## Polling or webhook

- **Polling (built).** `POST /api/carriers/poll` with `Authorization: Bearer <CRON_SECRET>`. For each registered provider it
  takes the `shipped` (not final) shipments of that carrier (oldest first, at most 2000), calls `track()` in batches of
  `maxBatch`, and sends the events to `ingest_carrier_events` with the secret-key client. One carrier failing does not stop
  the others (`failed` lists its code). With no provider it answers `{"providers":0}`. `CRON_SECRET` unset: the route is a
  404; a wrong token is a 401. Generate the secret with
  `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` (at least 24 characters) and call the route
  every 15 to 30 minutes from a scheduler that can send a POST with a header (any external cron:
  `curl -X POST -H "Authorization: Bearer ..." URL`; note that Vercel Cron calls routes with GET, so it needs a small GET
  wrapper or an external caller).
- **Webhook (not built).** If a carrier pushes events, add `POST /api/carriers/webhook/<carrier>`: verify the carrier's
  signature, map the payload with the same mapping function the provider uses, and call `ingest_carrier_events` with the
  secret-key client. Nothing else changes: the database function is the same. Prefer a webhook when the carrier offers one
  and keep the polling as a safety net.

Both use the admin (secret-key) client on purpose: there is no signed-in user, and `ingest_carrier_events` refuses every
client token.

## Counter program (labels)

Today the counter program prints the label and the staff scan its tracking barcode. If it can export a file (for example
a daily Excel/CSV with the number and the issue number), `/shipments/import-tracking` already reads it (columns
เลขที่รายการ, ขนส่ง, เลขพัสดุ). If it has its own API, add it the same way as a carrier: a provider whose `createShipment`
books the parcel and returns `trackingNo` (and `labelUrl`) and whose `track` returns its events. Calling `createShipment`
from `ship_out` is **not built**: it needs a decision about what happens when the carrier is down (see the questions below).

## What to ask the carrier (or the counter program vendor)

1. **API documentation** for tracking (and for booking and labels if wanted), with sample requests and responses, in
   English or Thai, and a sandbox or test account.
2. **Authentication:** API key, OAuth, IP allow-list? Who owns the account (our company or each brand owner)? How are keys
   rotated?
3. **Rate limits and batch size:** how many tracking numbers per call, calls per minute, any daily cap, cost per call.
4. **Status list:** every status code and its meaning, which ones are final (delivered, returned, lost), how a refused or
   undeliverable parcel is reported, and the time zone and format of the timestamps.
5. **Event identity:** does an event have a stable id? Can we ask "events since T"? How long is history kept?
6. **Webhook** support, signature scheme, retry policy, and a fixed IP to allow.
7. **Proof of delivery (POD):** is a signature or photo available, as a URL or a file, and for how long? (Our shipment
   detail already stores proof files; POD from the carrier would be attached with `add_shipment_proof`.)
8. **Labels:** can the API create the parcel and return a label (PDF or ZPL) and the tracking number? Which label sizes?
   Is the tracking number known before the label is printed?
9. **Tracking number format** (length, characters, check digit): our rule is 3 to 40 letters, digits and dashes.
10. **COD** (cash on delivery) and returns handling, if the shop uses them.
11. **Contract and support:** SLA of the API, a technical contact, the change notification process, test numbers that
    return every status.

## Safety rules that stay

- Customers never see the carrier's raw payload or who reported an event (`portal_shipment_events` has neither; `raw` and
  `created_by` have no client grant). Staff read `raw` only through `shipment_events_list`.
- Customers never see money; nothing here has any.
- `ingest_carrier_events` is executable by the service role only. The secret-key client lives in server code only.
- The demo accounts cannot write: every new function that changes data goes through `idem_begin`.
