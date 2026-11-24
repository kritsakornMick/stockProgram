import "./lib/load-env";
import { randomUUID } from "node:crypto";
import { connectDb } from "./lib/db";
import { assertDevEnvironment } from "./lib/guard";

// The privileged dev connection only establishes an existing admin's local SQL claims. Every
// campaign, batch, match, decision and commit still goes through the real guarded public RPCs.
assertDevEnvironment();
if (process.env.SUPABASE_DEV_PROJECT_REF !== "prwxwecmfoudzkxdnqll")
  throw Error("Unexpected dev project");
async function main() {
  const db = await connectDb();
  try {
    await db.query("begin");
    const admin = await db.query<{ id: string }>(
      "select id from public.profiles where role='admin' and is_active and not is_demo order by id limit 1",
    );
    if (!admin.rows[0]) throw Error("An active non-demo dev admin is required");
    await db.query(
      "insert into public.customers(code,name) values('BRAND-DEMO','แบรนด์ตัวอย่าง') on conflict(code) do nothing",
    );
    const brand = (
      await db.query<{ id: string }>(
        "select id from public.customers where code='BRAND-DEMO' and is_active",
      )
    ).rows[0]?.id;
    if (!brand) throw Error("An active BRAND-DEMO is required");
    const previous = await db.query(
      "select 1 from public.consumer_import_batches where customer_id=$1 and source_note='seed-consumers-v1' limit 1",
      [brand],
    );
    if (previous.rowCount) {
      await db.query("rollback");
      console.log("Consumer demo seed already exists; no data changed.");
      return;
    }
    if (
      (
        await db.query(
          "select 1 from public.consumers where customer_id=$1 limit 1",
          [brand],
        )
      ).rowCount
    )
      throw Error("Existing consumer data requires review before seeding");
    await db.query("select set_config('request.jwt.claims',$1,true)", [
      JSON.stringify({
        sub: admin.rows[0].id,
        role: "authenticated",
        aal: "aal2",
      }),
    ]);
    await db.query("set local role authenticated");
    const tags: string[] = [];
    const campaigns = [
      "ต้อนรับสมาชิกใหม่",
      "กิจกรรมต้นปี",
      "เพื่อนชวนเพื่อน",
      "สุขภาพสัตว์เลี้ยง",
      "สมาชิกหน้าร้าน",
      "ฤดูฝนแสนสุข",
      "ดูแลต่อเนื่อง",
    ];
    for (let i = 0; i < campaigns.length; i++) {
      const r = await db.query<{ r: { id: string } }>(
        "select public.consumer_tag_save($1,null,$2,$3,$4,$5,$6) r",
        [
          brand,
          campaigns[i],
          i % 2 ? "offline_activation" : "online_campaign",
          `2026-${String(i + 1).padStart(2, "0")}-01`,
          `2026-${String(i + 1).padStart(2, "0")}-28`,
          randomUUID(),
        ],
      );
      tags.push(r.rows[0]!.r.id);
    }
    const channels = [
      "line_oa",
      "website",
      "online_campaign",
      "offline_activation",
      "ces",
      "key_in",
      "other",
      "website",
      "line_oa",
    ];
    let received = 0;
    for (let month = 1; month <= 9; month++) {
      const channel = channels[month - 1]!;
      const kind = ["line_oa", "website", "online_campaign"].includes(channel)
        ? "online"
        : "offline";
      const batch = (
        await db.query<{ r: { id: string } }>(
          "select public.consumer_import_start($1,$2,$3,'seed-consumers-v1','invented-demo.csv',$4,$5,$6) r",
          [
            brand,
            kind,
            channel,
            tags[(month - 1) % 7],
            randomUUID(),
            `2026-${String(month).padStart(2, "0")}-15T03:00:00Z`,
          ],
        )
      ).rows[0]!.r.id;
      const rows: {
        row_no: number;
        name: string;
        phone: string;
        email: string;
      }[] = [];
      const push = (i: number, name?: string, phone?: string, email?: string) =>
        rows.push({
          row_no: rows.length + 1,
          name: name ?? `สมาชิกทดสอบ ${i}`,
          phone: phone ?? `080${String(i).padStart(7, "0")}`,
          email: email ?? `consumer-demo-${i}@example.com`,
        });
      if (month <= 8)
        for (let j = 1; j <= 250; j++) {
          const i = (month - 1) * 250 + j;
          push(
            i,
            i >= 1998 ? "สมาชิกทดสอบ คู่ซ้ำ" : undefined,
            i === 1999 || (i % 7 === 0 && i % 5 !== 0) ? "" : undefined,
            i === 1998 || i % 5 === 0 ? "" : undefined,
          );
        }
      // Repeat earlier members on a new channel, plus file duplicates and invalid rows.
      if (month > 1) for (let i = 1; i <= 35; i++) push(i);
      const first = rows[0];
      if (first) rows.push({ ...first, row_no: rows.length + 1 });
      rows.push({
        row_no: rows.length + 1,
        name: "",
        phone: "invalid",
        email: "broken",
      });
      if (month === 9)
        push(
          1997,
          "Different invented identity",
          undefined,
          "review-demo@example.com",
        );
      await db.query("select public.consumer_import_add_rows($1,$2,$3)", [
        batch,
        JSON.stringify(rows),
        randomUUID(),
      ]);
      await db.query("select public.consumer_import_check($1,$2)", [
        batch,
        randomUUID(),
      ]);
      const review = await db.query<{
        r: { rows: { row_no: number; candidates: { id: string }[] }[] };
      }>("select public.consumer_import_detail($1,'review',0,200) r", [batch]);
      for (const row of review.rows[0]!.r.rows)
        await db.query("select public.consumer_import_decide($1,$2,$3,$4,$5)", [
          batch,
          row.row_no,
          row.candidates[0] ? "merge" : "skip",
          row.candidates[0]?.id ?? null,
          randomUUID(),
        ]);
      await db.query("select public.consumer_import_commit($1,$2)", [
        batch,
        randomUUID(),
      ]);
      received += rows.length;
    }
    await db.query("commit");
    console.log(
      `Consumer demo seeded: 2,000 invented members, 9 batches, 7 campaigns, ${received} input rows.`,
    );
  } catch (e) {
    await db.query("rollback");
    throw new Error(
      e instanceof Error && /^[A-Z_]+$/.test(e.message)
        ? e.message
        : "Consumer demo seed failed; transaction rolled back",
    );
  } finally {
    await db.end();
  }
}
main().catch((e) => {
  console.error(e instanceof Error ? e.message : "Consumer demo seed failed");
  process.exitCode = 1;
});
