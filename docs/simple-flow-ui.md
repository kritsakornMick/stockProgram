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
