# ส่งมอบงานหลัก: ฐานข้อมูลผู้บริโภค — 20 ต.ค. 2026

## เรื่องที่เจ้าของต้องทำ / ตัดสินใจ

ไม่มีเรื่องที่ต้องตอบเพื่อทดลองงานหลักบน dev. ยังไม่ส่งขึ้น GitHub หรือ production.
ตามคำสั่งล่าสุด “เอาให้เสร็จไวที่สุดก่อนอะไรไม่จำเป็นตัดออก” รอบนี้ส่งงานหลัก และเลื่อนการปรับความเร็วข้อมูลใหญ่, ภาพทุกหน้า และ regression ครบทั้งระบบ. **ยังไม่ผ่านเงื่อนไขทั้งหมดของ prompt เดิม** โดยเฉพาะ performance test.

## งานที่ทำ

- Branch `consumer-db` เริ่มจาก main `1e5254f5910761303cb6cdcc0cc132c3f96b99d6` หลัง merge report-gaps; ไม่เปลี่ยนกลับไปทำบน report-gaps.
- `src/features/consumers/`: นำเข้า CSV/XLSX, mapping คอลัมน์, preview ปกปิดข้อมูล, ส่งเป็น chunks, clean/check, ตัดสินใจ review, commit/discard, key-in/edit, tags/campaigns, duplicate merge, รายละเอียดและเส้นทางสมาชิก.
- `src/app/(staff)/consumers/`: ภาพรวมสองแท็บ, 5 KPIs, ช่องทาง Online/Offline, รายเดือน, แคมเปญ, รายงานการประมวลผล/คุณภาพ, access log และ erase/purge.
- `src/app/(portal)/portal/consumers/`: ลูกค้าอ่าน/reveal/export เฉพาะแบรนด์จาก session; ไม่มีฟอร์มแก้ไข และ server/DB ปฏิเสธ brand ID ที่ลูกค้าส่งมา.
- `src/app/api/consumers/`: parse ไฟล์สูงสุด 5 MB, export Excel 5 ชีตและ export access log. ส่งออกต้องมีเหตุผล, มีสูตรรวม/ร้อยละ, escape ข้อความ, ค่าเริ่มต้นปกปิดข้อมูล.
- เพิ่ม feature switch, `profiles.consumer_access`, checkbox ในหน้า admin แก้ผู้ใช้, เมนูที่ตรงสิทธิ์, error ภาษาไทย และ generated DB types.
- `scripts/seed-consumers.ts` / `npm run seed:consumers`: ทำงานสำเร็จบน dev เท่านั้น **2,000 สมาชิกสมมติ / 9 batches / 7 campaigns / 2,299 input rows**, ทุกช่องทาง เดือน ม.ค.–ก.ย. 2569. ใช้ RPC จริง, อีเมล example.com, ไม่มีข้อมูลบุคคลจริง.

## Migrations และความปลอดภัย

ใช้ dev project `prwxwecmfoudzkxdnqll` เท่านั้น. ตรวจลำดับ migration บน main, carrier-ready และ dev ก่อน apply; ไม่มี out-of-order. Applied ทั้ง 13 ไฟล์ `20261020120001`–`20261020120013` โดยไม่แก้ไฟล์ที่ apply แล้ว:

1. `consumer_schema`: ตาราง/RLS/สิทธิ์/access flag/helpers/audit
2. `consumer_processing`: import, key-in, merge, erase/purge
3. `consumer_readers`: อ่าน/reveal/report/export/log
4. `consumer_upsert_tag_validation`: แก้ชื่อ SQL variable ของ tag
5.–6. `consumer_match_index_threshold`, `consumer_single_match_pass`: match แบบ set-based
7. `consumer_member_scope`: brand ในผลอ่านและล้าง staging candidates เมื่อ erase
8.–10. `consumer_similarity_candidates`, `consumer_similarity_gist`, `consumer_name_prefix_index`: ปรับ candidate index เป็นขั้นตอน
11. `consumer_edit_and_log_export`: ล้าง contact ตอนแก้ไขและส่งออก access log
12. `consumer_name_pair_index`: final GIN index ของ name pairs; ตัดสินด้วย similarity จริงตามเกณฑ์เดิม
13. `consumer_clean_whitespace`: SQL/TS สอดคล้องกันสำหรับ whitespace และเบอร์ที่ไม่มีตัวเลข

ทุกตารางใหม่มี RLS/policies/audit; authenticated ไม่มีสิทธิ์อ่าน PII ตรงจากตารางและ anon ไม่มีสิทธิ์. RPC ตรวจ feature/role/brand, write ใช้ idempotency และปฏิเสธ demo. Audit เก็บ ID/ข้อมูล redacted แทนค่าบุคคล. Search ผ่าน POST body. Reason ไม่อนุญาตโทรศัพท์/อีเมล. Erase/purge ล้างค่าใน history, staging และ identity ที่ถูก merge; access log เก็บถาวร.

## ผลตรวจ

| คำสั่ง/ชุดตรวจ | ผล |
|---|---|
| `npm run db:push` | ผ่าน: applied 13 migrations บน dev |
| `npm run db:types` | ผ่าน: generated ใหม่หลัง migration 13 |
| `npm run seed:consumers` | ผ่าน: 2,000 สมาชิก / 9 batches / 7 campaigns |
| `npm run lint` | ผ่าน: 0 errors/warnings |
| `npm run typecheck` | ผ่าน |
| `npm run test` | ผ่าน: 52 files / 1,844 tests รวม consumer unit 33 tests |
| `npm run test:db -- 600` | ผ่าน: access, cleaning ร่วมกับ TS, matching, commit/history/idempotency, report/log, erase/purge |
| `npm run test:db -- 602` | ผ่าน: ขอบเขตสิทธิ์/brand, edit/erase/export และกรณีเพิ่มเติม |
| `npm run test:db -- 550` | ผ่าน: demo read-only; ตรวจซ้ำท้ายรอบแล้ว |
| `npm run test:db -- 350` | ผ่าน: feature switches รวม consumers |
| `npm run build` | ผ่านรอบสุดท้าย: compile, TypeScript และ generate 153 pages สำเร็จ |
| E2E core desktop 1440 / mobile 390 | ผ่าน 6 tests (1.6 นาที); หลังแก้ layout ตารางมือถือ ตรวจซ้ำเส้นทางนำเข้า/ส่งออก ผ่านอีก 2 tests (1.2 นาที) |
| SQL performance 601 | **ไม่ผ่าน: 41,296.227 ms; เกณฑ์ 15,000 ms** |
| SQL/E2E ครบทั้งระบบ | ไม่รันครบในรอบเร่งงานหลัก |
| Supabase security/performance advisors | ไม่มี tool สำหรับ advisors ใน session นี้ จึงไม่ได้รันและไม่อ้างว่าผ่าน |

E2E core ทดสอบไฟล์ที่มี new/update/review/invalid → ปฏิเสธ commit ที่ยังไม่ตัดสินใจ → resolve → commit → reports → reasoned masked Excel 5 ชีต; ทดสอบ unflagged staff ไม่มีเมนู/เข้า URL หรือ export ไม่ได้ และ customer อ่าน/reveal ได้เฉพาะแบรนด์ตน. แก้ test locator ให้ตรวจ application alert ภายใน workspace เนื่องจาก Next.js มี route announcer alert ว่างนอก workspace; ไม่เปลี่ยนข้อกำหนดของระบบ. Fixture ใช้แบรนด์/ผู้ใช้ E2E แยกและ teardown ล้างเฉพาะข้อมูลทดสอบ.

SQL performance ใช้ `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` บน `consumer_import_check`, 20,000 staged rows เทียบ 145,000 consumers, คาด 18,000 update / 2,000 new, ทำใน transaction ที่ rollback. คง assertion 15 วินาทีและขนาด fixture เดิม; ไม่ลดเกณฑ์เพื่อให้ผ่าน. การทดลอง profile เพิ่มเติมถูกยกเลิกเมื่อเจ้าของสั่งเร่งงานหลัก และ rollback แล้ว. ไฟล์ใหญ่ระดับนี้ยังต้องปรับก่อนถือว่าผ่านตาม prompt.

## ภาพหน้าจอและขอบเขตที่เลื่อน

ดู mockup จริงและ source แบบ read-only แล้ว; ใช้โครงสองแท็บ/KPIs/ช่องทาง/รายเดือน/แคมเปญ/รายชื่อ/เส้นทางตามแบบด้วย DESIGN v2.2 และ shared components. ภาพนำเข้า review บน desktop/mobile อยู่ใน `docs/screenshots/consumer-db/`; ตรวจภาพแล้วว่า mapping/จำนวน/review candidates/การตัดสินใจ/ปุ่มยืนยันแสดงครบและปกปิด contact. พบและแก้คอลัมน์แคบใน mobile card โดยให้แต่ละ field เต็มแถว. ยังไม่ได้เก็บและเทียบภาพทุกหน้าตามข้อ 8 จึงไม่อ้างว่า visual QA ครบ.

## การตัดสินใจและข้อจำกัด

- วันที่คิดแบบ Bangkok inclusive, จำกัดช่วง 366 วัน. สมาชิกทั้งหมดสะสมถึงวันสิ้นสุด; สมาชิกใหม่/รายการส่งออกคิดวันเข้าร่วมในช่วง. ช่องทาง filter จากทุก touch แต่กราฟแจกแจงจากช่องทางแรก.
- Key-in แก้ contact ว่างได้โดยชัดเจน; tags เป็นการเพิ่ม. Import เก็บชื่อเดิมและเติมช่องว่าง/เปลี่ยน contact ตามกฎ; ไม่ขโมย contact ที่เป็นของ identity อื่น.
- Review merge หมายถึงนำแถวนั้นเข้าผู้สมัครที่เลือก; รวมสมาชิกเดิมสองรายใช้หน้าหาคนซ้ำ/merge แยก.
- Excel cohort ใช้วันที่/ช่องทาง/แคมเปญ ไม่ใช้ข้อความค้นหารายชื่อ; 5 ชีตตามตัวอย่าง โดยวางงานประมวลผล/คุณภาพต่อท้ายชีตแคมเปญ. Export จำกัด 50,000 members/touches และ log export 50,000 records.
- เก็บเฉพาะเลข mapping ใน localStorage; ไม่เก็บไฟล์, PII, คำค้น หรือเหตุผล. ออกจากหน้านำเข้าแล้วไม่ resume batch อัตโนมัติ.
- ฟังก์ชันล้าง/รวม/ลบใช้ brand lock และตรวจซ้ำตอน commit. ข้อมูลตัวอย่างใช้ BRAND-DEMO เดิมโดยไม่แก้ข้อมูลของแบรนด์/ผู้ใช้เดิม.
- ไม่รวม direct website/LINE connectors, address cleaning, scheduled contract purge และ FR-146 incident workflow; อัปเดตสถานะตามจริงใน REQUIREMENTS/PLAN.
- ไม่แตะไฟล์ owner ที่มีอยู่ก่อน: `assets/slide_pipeline_pdpa.png`, `prompts/consumer-database.md`, `prompts/simple-flow-report-gaps.md` และไม่อ่าน docs/private หรือข้อมูลจริง.

## Commits

- `ebac28f` — ฐานข้อมูล, RPC, privacy guards, generated types และ SQL tests
- `c393794` — หน้าจอ staff/portal, import/export, seed, integration และ unit/E2E tests
- เอกสารและภาพส่งมอบอยู่ใน commit ถัดจากสองรายการนี้ (`git log -3 --oneline`). ไม่มี push.

ตรวจ credential patterns ในไฟล์ที่เปลี่ยนแล้วไม่พบ. `git diff --check` ของ UI ผ่าน; migration ที่ apply แล้ว 3 ไฟล์มี blank line ท้ายไฟล์ จงใจไม่แก้ migration ที่ apply แล้ว. หลังส่งงานจะเหลือ untracked ของเจ้าของ 3 ไฟล์ที่ระบุไว้ข้างบนเท่านั้น.

## สรุปภาษาไทย

งานหลักนำเข้า จับคู่ ตรวจซ้ำ รวมสมาชิก และรายงานพร้อมทดลองบน dev.
มีเส้นทางสมาชิกและแคมเปญทุกช่องทาง พร้อมข้อมูลสมมติ 2,000 ราย.
พนักงานต้องได้รับสิทธิ์; ลูกค้าดูได้เฉพาะแบรนด์ตัวเอง.
โทรศัพท์/อีเมลปกปิดเป็นค่าเริ่มต้น; เปิดเต็มและส่งออกต้องมีเหตุผลและบันทึก.
ลองที่ เพิ่มเติม → ฐานข้อมูลผู้บริโภค หรือ portal → ฐานข้อมูลผู้บริโภค.
งานข้อมูลใหญ่ยังไม่ผ่าน 15 วินาที และการตรวจครบทุกหน้า/ทั้งระบบเลื่อนไว้ตามคำสั่งเร่งงานหลัก.
ไม่มีสิ่งที่เจ้าของต้องตอบตอนนี้; ยังไม่ push หรือ deploy.
