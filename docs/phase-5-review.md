# Phase 5 review

Reviewer: Opus · Date: 2026-10-13 · Scope: `d4cfdf2..72050dd`. The phase was split across two runs: the build run, then the finishing and fix run.

**Verdict: PASS.** No BLOCKER or MAJOR findings. All 8 categories of the boss's functional summary are now built.

## Checked by the reviewer
- **Blind counting:** `stock_count_lines` exposes only the listed columns through a column-level grant (migration `…090001`, line 169). The full row is reachable only through `count_lines_review()`.
- **Client name:** `git grep` finds no occurrence in text files.
- **DoD reported by the implementer:**

  | Check | Result |
  |---|---|
  | lint, typecheck | pass |
  | unit tests | 579 passed |
  | DB tests | 39/39 |
  | build | pass |
  | `test:conc` | 3 × 21/21 |
  | `test:e2e` | 2 × 152 passed |
  | `test:e2e:prod` | 9/9 |
  | advisors | no ERROR |

- **Root-cause fixes:**
  - The scan layout used `overflow-hidden`, so a sticky bar covered a button. This was a real bug on every scan screen.
  - `audit_log_tables()` read the whole log. It now uses a loose index scan (1065 ms → 36 ms).
  - A barcode test scanned before focus had moved.

## Accepted, with a note for the owner
- **E2E runs with 1 worker.** The implementer measured that the free-tier dev database stalls under parallel browser workers: a bare `BEGIN` took 5 s and queries that normally take 3 ms took 5–8 s. Each page query is fast on its own.
  - This is a property of the free dev instance, not of the code.
  - Keep 1 worker until the project moves to a paid tier or a VPS, then restore parallelism (STANDARDS §8).
  - Production sizing is a Phase 7 decision.
- **Deferred:** serial counting, the staff productivity report, a real aging chart, the permissive-policy WARN on invoices, and tax invoices.
- **Migration `…090004` recovery:** a failed partial push, fixed by hand. Before Phase 7, prove that the full migration set applies cleanly on an **empty** database (STANDARDS §5.1).

## Owner questions (needed before go-live, not before the demo)
- Real rate card per customer.
- Company profile for the invoice header.
- VAT registration and rate.

## สรุปภาษาไทยสำหรับเจ้าของโปรเจกต์
**เฟส 5 ผ่าน และระบบครบทั้ง 8 หมวดตามเอกสารหัวหน้าแล้ว**
- นับสต็อกแบบมองไม่เห็นยอดในระบบ แอดมินอนุมัติก่อนระบบปรับยอด
- ค่าบริการคิดจากงานจริง มีใบแจ้งค่าบริการ และลูกค้าเห็นใบแจ้งของตัวเอง
- มีหน้าดูประวัติการแก้ไขทั้งหมด

**ข้อสังเกต:** ฐานข้อมูลฟรีที่ใช้ทดสอบช้าลงมากเมื่อมีคนใช้พร้อมกันหลายคน การใช้งานปกติไม่มีปัญหา แต่ตอนขึ้นระบบจริงควรใช้แพ็กเกจที่แรงกว่านี้ (Supabase Pro หรือ VPS ตามแผน)
