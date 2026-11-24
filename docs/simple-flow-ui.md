# Simple flow UI (branch `simple-flow-ui`)

The app now shows a simple SKU stock system. Everything else is **hidden, not deleted**.

## What people see

- Staff menu: สินค้า · รับสินค้า · ส่งของออก · สต็อกคงเหลือ · รายงาน · เพิ่มเติม (admin: ผู้ใช้, เจ้าของสินค้า, ตั้งค่า, ประวัติการแก้ไข)
- Header quick actions: + รับสินค้า, + ส่งของออก
- Dashboard: on-hand total, รอส่ง, ส่งแล้ววันนี้, recent activity
- Reports: สต็อกคงเหลือ, การเคลื่อนไหวสต็อก, สินค้าที่รับเข้า, รายการส่งของออก, รายงานรับ-ส่งสินค้า (each with Excel)
- Customer portal: สต็อก, สินค้าที่รับเข้า, รายการส่งของ (tracking link, recipient phone), Excel for each, no money
- Returned parcels go back into stock with ปรับยอดสต็อก and the reason รับคืน. Cancel is only for รอส่ง; shipped parcels use ตีกลับ. The undo button of ถึงแล้ว / ตีกลับ shows only on the Bangkok day the status was set

## How things are hidden

| Hidden | How |
|---|---|
| orders, pick/pack/ship, returns | switch `orders` → section layouts call `requireFeature("orders")` (404); menu item only when on |
| stock counts, count report | switch `counts` |
| billing, invoices, rate cards | switch `billing` (also in admin settings) |
| pack sizes | switch `pack_sizes` (product form, receive screen) |
| serials, receive by invoice | existing switches `serials`, `invoice_receiving` |
| move/transfer, labels/QR, scan lookup, stock import file, location management (`/admin/warehouses`), cost revaluation, client-format/sales/value/aging/expiring reports | switch `advanced_tools` ("เครื่องมือเพิ่มเติมของคลัง", default off): the pages and downloads answer 404 and the database functions raise `FEATURE_DISABLED`; with it on they come back in เพิ่มเติม and in the report hub |
| notification bell | just not linked |

Switches live in the settings page (admin) and are read through `app_features()`.

## Product photos (Cloudflare R2)

Set `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` in `.env.local` (server only,
never `NEXT_PUBLIC_`). Without them every photo control is hidden and a box icon is shown instead.
The browser compresses the picture (long edge ≤ 1600 px, WebP/JPEG), a staff-only route stores it as
`products/<productId>/<uuid>.webp`, and pages use one-hour presigned links.

## Activities, proofs and allocation report (2026-10-19)

- Ship-out has an optional กิจกรรม / แคมเปญ field. Import templates have กิจกรรม; a reference
  must use one activity, while unreferenced name/address/activity combinations form separate shipments.
- Staff can edit the activity inline on the shipment detail (except cancelled shipments).
  Staff and portal lists show it; both existing Excel exports include กิจกรรม.
- Shipment detail has หลักฐานการส่งมอบ: up to five photos/PDFs, camera or file input, optional
  note, previews and deletion with inline confirmation. Images are compressed before upload.
  Without R2 configuration upload controls are hidden; existing proof metadata is still shown.
- A paperclip/count links staff to proofs. Portal shipment rows link to a read-only proof page
  by shipment number. Both use the same RLS-protected file GET endpoint.
- รายงานรับ-ส่งสินค้า is always in the report hub, including with advanced tools off.
  Staff filters: customer, Bangkok creation-date range, status and search. One row per product,
  location and lot allocation; BBD, earliest receipt date, recipient, activity and proof count.
- Portal has a รายงานรับ-ส่งสินค้า link next to shipment tabs, with its own page/export;
  customer comes from the session. Neither report contains money; the portal has no customer code.
- The product create/edit form now shows รายละเอียดสินค้า directly, outside เพิ่มเติม.
  Product detail and the combined report display it too.
- The public tracking page does not change.

Desktop/mobile proof and report screenshots: `docs/screenshots/report-gaps/`.
Verification and remaining seed-data/advisor limitations: `docs/report-gaps-handoff.md`.

## Carrier-ready, stage A (2026-10-20, branch `carrier-ready`)

The shop sends parcels with many carriers and prints the labels (with tracking barcodes) in a separate counter
program. There is no carrier API yet. These screens make the daily dispatch easy now and prepare the data for an API
later (`docs/carrier-integration.md`). The buttons are on the `ส่งของออก` page; the menu stays as it was.

- **ยิงส่งมอบขนส่ง** `/shipments/scan`. Pick the carrier once (remembered in this browser). Step 1: scan the QR on the
  shipment slip (the issue number GI-…) or type part of the recipient name, phone or issue number and pick a suggestion
  (waiting shipments first, then shipped ones, which can be corrected). The recipient, address, full phone and the items
  with their quantities are shown to double-check the parcel. Step 2: scan the barcode on the carrier label: the number
  is saved with `set_shipment_tracking`, a big green "ผูกแล้ว ✓" and a short high beep, and the field is ready for the
  next parcel. An error (a number another shipment already has, a barcode that is not a tracking number, no carrier
  chosen) is a big red answer and a low double buzz; the shipment stays loaded so the right label can be scanned. A
  mute button (remembered) turns the beep off; the vibration stays. "วันนี้ยิงแล้ว N กล่อง" counts today's (Bangkok day)
  `shipped` events of the whole shop. "ยังไม่ได้ยิง" lists the waiting shipments (oldest first, up to 200) with a
  customer filter; clicking one loads it into step 1. Works on a phone with the camera scanner of the scan field.
- **ใบปะหน้า** `/shipments/slips`. Four slips per A4 page (each A6, 105 x 148.5 mm, dashed cut lines), one per
  shipment: a QR of the issue number, the issue number large, customer, date, activity, the recipient name, phone and
  address, the items with quantities, and the total. No prices. `?id=…&id=…` prints the shipments ticked in the list (a
  checkbox column and "พิมพ์ใบปะหน้าที่เลือก"); `?scope=pending` prints every waiting shipment, optionally of one customer
  and a creation-date range ("พิมพ์ทั้งหมดที่รอส่ง" follows the list filters, which now include a date range). At most 200
  slips per print; nothing chosen prints nothing.
- **นำเข้าเลขพัสดุ** `/shipments/import-tracking`. Upload the file from the label program (columns เลขที่รายการ,
  ขนส่ง, เลขพัสดุ), see every bad row with its number (unknown issue, cancelled or delivered, a number another parcel
  has, a bad number, an unknown carrier), fix and check again, then import. All or nothing. A default carrier can fill
  the rows that have none.
- **ประวัติรายการส่ง.** The staff shipment detail has a history timeline (with who reported each event: พนักงาน,
  นำเข้าไฟล์, ขนส่งแจ้ง, ระบบ) and the customer's shipment page shows the same events (never who, never the carrier's raw
  data), both from `shipment_events`. The older computed timeline stays only as a fallback when the events cannot be read.

Screenshots: `docs/screenshots/carrier-ready/`.
