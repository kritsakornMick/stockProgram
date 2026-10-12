# Phase 4 review

Reviewer: Opus · Date: 2026-10-12 · Scope: `7adf7c9..d66d3d2`. This covers the Phase 4 work, the cloud merge `origin/phase-4-theme` (Pinnacle theme plus the new logo), the Definition of Done run on the merged code, and the report.

**Verdict: PASS.** No BLOCKER or MAJOR findings.

## Checked by the reviewer
- **Public tracking:** `track_lookup`, `track_gate` and `rate_limit_hit` are callable only by `service_role`. anon and authenticated have no execute grant. The output masks the recipient to the first character followed by `●●●`, and it contains no phone number, address or items.
- **Client name:** `git grep` for the real name finds nothing in text files.
- **DoD reported by the implementer, all run on the merged theme code:**
  - `npm run check`: pass (492 unit tests, 34 DB test files);
  - `test:conc`: 3 runs × 16/16, including the 20-orders-against-10-available oversell test;
  - `test:e2e`: 124/124, twice in a row;
  - `test:e2e:prod`: pass;
  - advisors: no new security errors.

## Accepted decisions (owner to confirm; report §4)
- Good returns go to RECEIVING by default. Damaged returns go to DAMAGED. Destroying stock uses an adjustment.
- Tracking rate limits: 10 per minute and 100 per day per visitor, 2000 per minute overall.
- Cancelling an order needs a reason of at least 5 characters.
- Goods issues refuse stock that is reserved for orders. This goes beyond the prompt and is correct.

## Carried forward
- **`db:backup` / `db:restore` were never run end to end**, because this machine has no `pg_dump` and no Docker. Run them once before relying on them. Owner step: install the PostgreSQL client tools.
- **Phase 6:** packing photos (R2), mail-out, labels and EMS.
- **Per-customer return policy (FR-73).**

## สรุปภาษาไทยสำหรับเจ้าของโปรเจกต์
**เฟส 4 ผ่าน** ระบบทำงานครบวงจร ออเดอร์ → หยิบ (สแกนผิดหน้าจอแดง มีเสียงเตือน) → แพ็ก → ส่ง → รับคืน มีหน้าเช็คพัสดุให้คนทั่วไปใช้ และหน้าลูกค้าเห็นออเดอร์ของตัวเองแบบสด

ทดสอบให้สั่งออเดอร์พร้อมกัน 20 ออเดอร์ ทั้งที่มีของแค่ 10 ชิ้น ระบบรับได้ 10 ออเดอร์พอดี ไม่มีการขายเกินของที่มี
