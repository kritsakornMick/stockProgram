# Phase 3b review

Reviewer: Opus · Date: 2026-10-10 · Scope: `d4de85f..08f86af`. That covers the local Sonnet work, the cloud session (F5–F9) and the local fix pass. Checked against `prompts/phase-3b-cost-sales-ux.md`.

**Verdict: PASS.** No BLOCKER or MAJOR findings. Two minor items carry into Phase 4 (below).

## Checked by the reviewer
- **Cost in `apply_movement`** (`20261009090004`): one UPDATE locks and changes the pool, after the stock-row lock, so the lock order is the same everywhere (stock rows, then pools by lot, null first).
  - **Weighted average:** correct for receive and import.
  - **Outbound and moved/found stock:** valued at the pool average; an empty pool takes the incoming or standard cost.
  - **Unknown cost:** stays unknown until an admin revalues it.
  - **Concurrency:** the cost concurrency tests pass.
- **Feature switches:**
  - Enforced in the database via `private.require_feature` on the affected RPCs (lots, serials, invoice receiving, portal), not only hidden in the UI.
  - Data is kept when a switch is off.
- **Deactivated customer:** the app shows "บัญชีนี้ไม่มีสิทธิ์เข้าใช้งาน" via `/auth/denied` → `/login?error=no-access`. The E2E change in `7c35ef3` fixed a test race, not app behaviour; checked in the code.
- **Local fix pass:** the phone layout width bug (sr-only header escaping its scroll wrapper) and the quick-receive warehouse race were both real bugs that only the local E2E caught. Both are fixed.

## Command results (reviewer + local fix pass)
| Command | Result |
|---|---|
| `npm run check` (reviewer re-run) | pass: unit 373/373, DB 27/27, build ok |
| `npm run test:conc` ×3 (reviewer) | pass |
| `npm run test:e2e` ×2 (fix pass) | pass: 100 passed, 1 skipped, both runs |
| `npm run test:e2e:prod` | 9/9 on the 2nd attempt; see MINOR-2 |

## MINOR (carry into Phase 4 Task 0)
- **MINOR-1 · Timing assertions in DB tests:** the "5000-row import under 6 s" tests in `150_` and `230_` failed once (6.9 s / 7.4 s) on a loaded machine.
  - Keep the 6 s target as a performance check, but measure **server time** (`clock_timestamp()` inside the transaction), not wall time including the network.
  - If the test stays flaky, relax it to 10 s and log the measured time.
- **MINOR-2 · `realtime.spec.ts:116` (stock list follows another device within 3 s):** failed once in prod mode and once in dev while a heavy game was running on the machine.
  - Run it 10× (`--repeat-each=10`) on an idle machine.
  - If it still fails at all, add a trace (`trace: 'retain-on-failure'`) and find the cause.
  - Do not just widen the bound.

## Process note (cloud session)
- **Network limit:** Anthropic cloud sessions can only reach the internet over HTTP/HTTPS. The DB, concurrency and E2E tests cannot run there.
- **Split that works:** cloud does UI work, checked with lint, typecheck, unit tests and build; the full Definition of Done runs locally.
- **Caught only locally:** this split found 8 E2E failures, including 2 real UX bugs, that the cloud could not have seen.

## สรุปภาษาไทยสำหรับเจ้าของโปรเจกต์
**เฟส 3b ผ่านแล้ว** ทั้งหมดนี้ใช้งานได้และผ่านเทสต์
- ต้นทุนและมูลค่าสต็อก
- ราคาขายและรายงานยอดขาย
- รับสินค้าด่วน
- ผูกบาร์โค้ด และหน้าสแกนค้นหา
- หน้าจอเรียบง่ายพร้อมเมนู 6 อย่าง
- สวิตช์เปิด-ปิดฟีเจอร์

**เทสต์ในเครื่องเจอบั๊กจริง 2 ตัวที่ cloud ตรวจไม่เจอ** แก้แล้วทั้งคู่
1. หน้าเว็บบนมือถือกว้างเกินจอ ทำให้กดปุ่มบางปุ่มไม่ได้
2. รับสินค้าด่วนอาจลงผิดคลัง ถ้าเลือกคลังเร็วเกินไป

**ข้อสังเกต:** ตอนรันเทสต์มีเกมเปิดอยู่ในเครื่อง ทำให้เทสต์ที่จับเวลาบางตัวช้าเกินกำหนดไปรอบหนึ่ง ครั้งหน้าที่ให้ระบบรันเทสต์ ควรปิดโปรแกรมหนักๆ ก่อน
