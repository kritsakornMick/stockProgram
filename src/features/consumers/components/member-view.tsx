"use client";
import { useState } from "react";
import { z } from "zod";
import { EyeIcon, SaveIcon, Trash2Icon, MergeIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FilterField } from "@/components/filter-bar";
import { Timeline } from "@/components/timeline";
import { formatDateTime } from "@/lib/dates";
import {
  CHANNELS,
  detailSchema,
  searchSchema,
  type ConsumerDetail,
  type ConsumerTag,
} from "../types";
import { ConsumerCard, ReportTable } from "./report-view";
import { type ConsumerApi, ConsumerUiError } from "./use-consumer-api";

export function ConsumerMemberForm({
  brand,
  tags,
  api,
  member,
  onSaved,
  disabled,
}: {
  brand: string | null;
  tags: ConsumerTag[];
  api: ConsumerApi;
  member?: ConsumerDetail["member"];
  onSaved: () => Promise<void>;
  disabled: boolean;
}) {
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const d = new FormData(form);
        api.run(async () => {
          await api.call(
            "consumer_upsert",
            {
              p_customer_id: brand,
              p_consumer_id: member?.id ?? null,
              p_full_name: String(d.get("name")),
              p_phone: String(d.get("phone") ?? "") || null,
              p_email: String(d.get("email") ?? "") || null,
              p_tag_ids: d.getAll("tags"),
              p_reason: String(d.get("reason")),
              p_channel_type: "offline",
              p_channel: "key_in",
            },
            z.object({ id: z.uuid() }),
          );
          await onSaved();
          api.resetKeys();
          api.setNotice("บันทึกสมาชิกแล้ว");
          if (!member) form.reset();
        });
      }}
    >
      <div className="grid gap-3 md:grid-cols-3">
        <FilterField label="ชื่อสมาชิก" htmlFor="member-name">
          <Input
            id="member-name"
            name="name"
            defaultValue={member?.full_name ?? ""}
            required
            maxLength={200}
            disabled={disabled}
            autoComplete="off"
          />
        </FilterField>
        <FilterField label="โทรศัพท์" htmlFor="member-phone">
          <Input
            id="member-phone"
            name="phone"
            defaultValue={member?.phone ?? ""}
            inputMode="tel"
            maxLength={200}
            disabled={disabled}
            autoComplete="off"
          />
        </FilterField>
        <FilterField label="อีเมล" htmlFor="member-email">
          <Input
            id="member-email"
            name="email"
            type="email"
            defaultValue={member?.email ?? ""}
            maxLength={500}
            disabled={disabled}
            autoComplete="off"
          />
        </FilterField>
      </div>
      <fieldset>
        <legend className="mb-2 font-semibold">แคมเปญ / แท็ก</legend>
        <div className="flex flex-wrap gap-3">
          {tags.map((t) => (
            <label
              key={t.id}
              className="flex min-h-11 items-center gap-2 rounded-md border border-border px-3"
            >
              <input
                type="checkbox"
                name="tags"
                value={t.id}
                defaultChecked={member?.tags.some((x) => x.id === t.id)}
                disabled={disabled}
              />
              {t.name}
            </label>
          ))}
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          เมื่อแก้ไข จะเพิ่มแท็กที่เลือกและเก็บแท็กเดิมไว้เพื่อรักษาประวัติ
        </p>
      </fieldset>
      <FilterField
        label="เหตุผลการเพิ่ม / แก้ไข (ไม่ใส่ชื่อหรือข้อมูลติดต่อ)"
        htmlFor="member-reason"
      >
        <Input
          id="member-reason"
          name="reason"
          required
          minLength={5}
          maxLength={200}
          disabled={disabled}
        />
      </FilterField>
      <p className="text-sm text-muted-foreground">
        ต้องมีชื่อและโทรศัพท์หรืออีเมลที่ถูกต้องอย่างน้อยหนึ่งอย่าง
        ช่องทางของรายการนี้: Offline · คีย์ข้อมูล
      </p>
      <Button type="submit" disabled={disabled || api.pending}>
        <SaveIcon />
        บันทึกสมาชิก
      </Button>
    </form>
  );
}
export function ConsumerMemberView({
  detail,
  onDetail,
  portal,
  brand,
  tags,
  api,
  disabled,
}: {
  detail: ConsumerDetail;
  onDetail: (detail: ConsumerDetail) => void;
  portal: boolean;
  brand: string | null;
  tags: ConsumerTag[];
  api: ConsumerApi;
  disabled: boolean;
}) {
  const [reason, setReason] = useState("");
  const [revealed, setRevealed] = useState(false);
  const [erase, setErase] = useState(false);
  const [edit, setEdit] = useState(false);
  const [mergeText, setMergeText] = useState("");
  const [target, setTarget] = useState("");
  const m = detail.member;
  const refresh = async () => {
    onDetail(await api.call("consumer_get", { p_id: m.id }, detailSchema));
    setRevealed(false);
    setEdit(false);
  };
  const labels: Record<string, string> = {
    new: "สมัครสมาชิกใหม่",
    matched_phone: "พบสมาชิกด้วยโทรศัพท์",
    matched_email: "พบสมาชิกด้วยอีเมล",
    review_merge: "รวมรายการ",
    key_in: "เพิ่มด้วยการคีย์",
    edit: "แก้ไขข้อมูล",
  };
  return (
    <div className="flex flex-col gap-5" data-testid="consumer-member-detail">
      <ConsumerCard title={`สมาชิก ${m.member_no}`}>
        <dl className="grid gap-4 sm:grid-cols-3">
          {[
            ["ชื่อ", m.full_name],
            ["โทรศัพท์", m.phone],
            ["อีเมล", m.email],
          ].map(([l, v]) => (
            <div key={l}>
              <dt className="text-sm text-muted-foreground">{l}</dt>
              <dd className="mt-1 text-lg font-semibold break-all">
                {v ?? "—"}
              </dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 text-sm text-muted-foreground">
          {revealed
            ? "กำลังแสดงข้อมูลเต็ม · บันทึกเหตุผลแล้ว"
            : "ปิดข้อมูลส่วนบุคคลอยู่"}{" "}
          · ช่องทางแรก {CHANNELS[m.first_channel]} · แคมเปญ{" "}
          {m.tags.map((t) => t.name).join(", ") || "—"}
        </p>
        {m.erased_at ? (
          <p className="mt-3 font-semibold">ลบข้อมูลส่วนบุคคลแล้ว</p>
        ) : null}
        {!m.erased_at ? (
          <div className="mt-4 flex flex-col gap-3">
            <FilterField
              label="เหตุผลที่ต้องใช้ข้อมูล (อย่างน้อย 5 ตัวอักษร ไม่ใส่ข้อมูลส่วนบุคคล)"
              htmlFor={`reason-${m.id}`}
            >
              <Input
                id={`reason-${m.id}`}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                minLength={5}
                maxLength={200}
                autoComplete="off"
              />
            </FilterField>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                disabled={disabled || api.pending || reason.trim().length < 5}
                onClick={() =>
                  api.run(async () => {
                    onDetail(
                      await api.call(
                        "consumer_reveal",
                        { p_id: m.id, p_reason: reason },
                        detailSchema,
                      ),
                    );
                    setRevealed(true);
                  })
                }
              >
                <EyeIcon />
                แสดงข้อมูลเต็ม
              </Button>
              {revealed ? (
                <Button variant="ghost" onClick={() => api.run(refresh)}>
                  ปิดข้อมูลเต็ม
                </Button>
              ) : null}
              {!portal && revealed && !m.merged_into ? (
                <Button
                  variant="secondary"
                  disabled={disabled || api.pending}
                  onClick={() => setEdit((v) => !v)}
                >
                  แก้ไขสมาชิก
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}
      </ConsumerCard>
      {edit && revealed && !portal ? (
        <ConsumerCard title="แก้ไขสมาชิก">
          <ConsumerMemberForm
            brand={brand}
            tags={tags}
            api={api}
            member={m}
            disabled={disabled}
            onSaved={refresh}
          />
        </ConsumerCard>
      ) : null}
      <ConsumerCard title="เส้นทางสมาชิก">
        <Timeline
          testId="consumer-journey"
          steps={detail.touches.map((t, i) => ({
            key: String(t.id),
            label: `${CHANNELS[t.channel]} · ${labels[t.result] ?? t.result}`,
            detail: (
              <>
                {formatDateTime(t.occurred_at)}
                {t.campaign ? ` · ${t.campaign}` : ""}
                <span className="block">
                  เปลี่ยนฟิลด์:{" "}
                  {t.changed_fields.join(", ") || "ไม่มีการเปลี่ยนข้อมูล"}
                </span>
              </>
            ),
            state: i === detail.touches.length - 1 ? "current" : "done",
          }))}
        />
        {!detail.touches.length ? (
          <p className="text-muted-foreground">ยังไม่มีเส้นทางสมาชิก</p>
        ) : null}
      </ConsumerCard>
      <section>
        <h2 className="mb-3 text-xl font-semibold">ประวัติรายฟิลด์</h2>
        <ReportTable
          title="ประวัติรายฟิลด์"
          headers={["วันเวลา", "ฟิลด์", "ค่าเดิม", "ค่าใหม่"]}
          rows={detail.changes.map((h) => [
            formatDateTime(h.changed_at),
            h.field,
            h.old_value,
            h.new_value,
          ])}
        />
      </section>
      {!portal && !m.erased_at && !m.merged_into ? (
        <ConsumerCard title="รวมสมาชิก / ลบตามคำขอเจ้าของข้อมูล">
          <div className="flex flex-col gap-3">
            <FilterField
              label="รหัสสมาชิกที่จะเก็บไว้ เช่น M-000001"
              htmlFor="merge-member"
            >
              <Input
                id="merge-member"
                value={mergeText}
                onChange={(e) => {
                  setMergeText(e.target.value);
                  setTarget("");
                }}
              />
            </FilterField>
            <Button
              variant="secondary"
              disabled={disabled || api.pending || !mergeText}
              onClick={() =>
                api.run(async () => {
                  const found = await api.call(
                    "consumer_search",
                    {
                      p_customer_id: brand,
                      p_text: mergeText,
                      p_tag_id: null,
                      p_channel: null,
                      p_cursor: null,
                      p_limit: 50,
                      p_from: null,
                      p_to: null,
                    },
                    searchSchema,
                  );
                  const row = found.rows.find(
                    (x) => x.member_no === mergeText.trim() && x.id !== m.id,
                  );
                  if (!row)
                    throw new ConsumerUiError("ไม่พบรหัสสมาชิกอื่นในแบรนด์นี้");
                  setTarget(row.id);
                })
              }
            >
              ตรวจรหัสสมาชิก
            </Button>
            {target ? (
              <Button
                variant="secondary"
                disabled={disabled || api.pending || reason.trim().length < 5}
                onClick={() =>
                  api.run(async () => {
                    await api.call(
                      "consumer_merge",
                      { p_keep_id: target, p_merge_id: m.id, p_reason: reason },
                      z.unknown(),
                    );
                    await refresh();
                    api.setNotice("รวมสมาชิกแล้ว");
                  })
                }
              >
                <MergeIcon />
                ยืนยันรวมเข้ากับ {mergeText}
              </Button>
            ) : null}
            <label className="flex min-h-11 items-center gap-2">
              <input
                type="checkbox"
                checked={erase}
                onChange={(e) => setErase(e.target.checked)}
                disabled={disabled}
              />
              ยืนยันลบชื่อ โทรศัพท์ อีเมล และค่าประวัติของสมาชิกนี้
            </label>
            <Button
              variant="destructive"
              disabled={
                disabled || api.pending || !erase || reason.trim().length < 5
              }
              onClick={() =>
                api.run(async () => {
                  await api.call(
                    "consumer_erase",
                    { p_id: m.id, p_reason: reason },
                    z.unknown(),
                  );
                  await refresh();
                  api.setNotice("ลบข้อมูลส่วนบุคคลแล้ว");
                })
              }
            >
              <Trash2Icon />
              ลบตามคำขอเจ้าของข้อมูล
            </Button>
          </div>
        </ConsumerCard>
      ) : null}
    </div>
  );
}
