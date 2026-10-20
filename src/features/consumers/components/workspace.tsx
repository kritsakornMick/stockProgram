"use client";
import Link from "next/link";
import { useState } from "react";
import { z } from "zod";
import {
  UsersIcon,
  DownloadIcon,
  PlusIcon,
  RefreshCwIcon,
  MergeIcon,
  SaveIcon,
} from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { FilterBar, FilterField } from "@/components/filter-bar";
import { SearchField } from "@/components/search-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Timeline } from "@/components/timeline";
import { formatDate, formatDateTime, formatNumber } from "@/lib/dates";
import { PortalTabs } from "@/features/portal/components/portal-tabs";
import {
  ConsumerReportView,
  ConsumerCard,
  ReportTable,
  ProcessingReports,
} from "./report-view";
import { ConsumerImportView, SELECT } from "./import-view";
import { ConsumerMemberForm, ConsumerMemberView } from "./member-view";
import { ConsumerUiError, useConsumerApi } from "./use-consumer-api";
import {
  CHANNELS,
  reportSchema,
  searchSchema,
  tagSchema,
  detailSchema,
  duplicateSchema,
  logsSchema,
  type ConsumerBoot,
  type ConsumerTag,
  type ConsumerScreen,
  type Channel,
} from "../types";

const LINK =
  "inline-flex min-h-11 items-center justify-center rounded-full border border-border bg-card px-4 font-semibold hover:bg-primary-soft";
export function ConsumerWorkspace({
  boot,
  screen,
}: {
  boot: ConsumerBoot;
  screen: ConsumerScreen;
}) {
  const api = useConsumerApi();
  const [filters, setFilters] = useState(boot.filters);
  const [draft, setDraft] = useState(boot.filters);
  const [tags, setTags] = useState(boot.tags);
  const [report, setReport] = useState(boot.report);
  const [search, setSearch] = useState(boot.search);
  const [detail, setDetail] = useState(boot.detail);
  const [tab, setTab] = useState<"overview" | "members">("overview");
  const [add, setAdd] = useState(false);
  const [reason, setReason] = useState("");
  const [full, setFull] = useState(false);
  const [pairs, setPairs] = useState<z.infer<typeof duplicateSchema>>([]);
  const [logs, setLogs] = useState<z.infer<typeof logsSchema>>([]);
  const [purge, setPurge] = useState("");
  const [editingTag, setEditingTag] = useState<ConsumerTag | null>(null);
  const disabled = boot.isDemo;
  const base = boot.portal ? "/portal/consumers" : "/consumers";
  const rpcFilters = (f = filters) => ({
    p_customer_id: boot.portal ? null : f.brand,
    p_from: f.from,
    p_to: f.to,
    p_channel: f.channel,
    p_tag_id: f.tag,
  });
  async function refresh(
    f = filters,
    append = false,
    cursor: string | null = null,
  ) {
    const args = rpcFilters(f);
    const nextReport = await api.call("consumer_report", args, reportSchema);
    const nextSearch = await api.call(
      "consumer_search",
      { ...args, p_text: f.text || null, p_cursor: cursor, p_limit: 50 },
      searchSchema,
    );
    const nextTags = await api.call(
      "consumer_tags_list",
      { p_customer_id: boot.portal ? null : f.brand },
      z.array(tagSchema),
    );
    setReport(nextReport);
    setSearch(
      append
        ? { ...nextSearch, rows: [...search.rows, ...nextSearch.rows] }
        : nextSearch,
    );
    setTags(nextTags);
    setFilters(f);
    setDraft(f);
    if (!append) setDetail(null);
  }
  async function exportFile(accessLogs = false) {
    if (reason.trim().length < 5)
      throw new ConsumerUiError("กรุณาระบุเหตุผลส่งออกอย่างน้อย 5 ตัวอักษร");
    const response = await fetch(
      accessLogs ? "/api/consumers/access-export" : "/api/consumers/export",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          accessLogs
            ? { p_customer_id: filters.brand, p_reason: reason }
            : {
                ...rpcFilters(),
                p_reason: reason,
                p_reveal: full,
              },
        ),
        cache: "no-store",
      },
    );
    if (!response.ok) {
      const json: unknown = await response.json().catch(() => null);
      const parsed = z.object({ message: z.string() }).safeParse(json);
      throw new ConsumerUiError(
        parsed.success
          ? parsed.data.message
          : "ส่งออกไม่สำเร็จ กรุณาลองอีกครั้ง",
      );
    }
    const url = URL.createObjectURL(await response.blob());
    const a = document.createElement("a");
    a.href = url;
    a.download = accessLogs
      ? "consumer-access-log.xlsx"
      : "consumer-report.xlsx";
    a.click();
    URL.revokeObjectURL(url);
    api.setNotice("ส่งออก Excel แล้ว และบันทึกเหตุผลเรียบร้อย");
  }
  const applyChannel = (channel: Channel) =>
    api.run(() => refresh({ ...filters, channel }));
  const simpleScreens = screen === "overview" || screen === "reports";
  const brandChanged = (brand: string) => {
    const f = { ...filters, brand, tag: null, text: "" };
    setDraft(f);
    api.resetKeys();
    setPairs([]);
    setLogs([]);
    setEditingTag(null);
    api.run(() => refresh(f));
  };
  return (
    <div
      className="flex flex-col gap-5"
      aria-busy={api.pending}
      data-testid="consumer-workspace"
    >
      <PageHeader
        title="ฐานข้อมูลผู้บริโภค"
        description="สมาชิก แคมเปญ และเส้นทางจากทุกช่องทาง"
        backHref={screen === "member" ? base : undefined}
        actions={
          !boot.portal ? (
            <Link href="/consumers/import" className={LINK}>
              นำเข้าไฟล์
            </Link>
          ) : undefined
        }
      />
      {boot.portal ? (
        <PortalTabs
          active="consumers"
          showConsumers
          showOrders={boot.showOrders}
        />
      ) : (
        <nav
          className="flex flex-wrap gap-2"
          aria-label="งานฐานข้อมูลผู้บริโภค"
        >
          {[
            ["", "ภาพรวม / สมาชิก"],
            ["/import", "นำเข้า"],
            ["/tags", "แคมเปญ"],
            ["/duplicates", "หาคนซ้ำ"],
            ["/reports", "รายงาน"],
            ["/logs", "บันทึกการเข้าถึง"],
          ].map(([path, label]) => (
            <Link key={path} href={`${base}${path}`} className={LINK}>
              {label}
            </Link>
          ))}
        </nav>
      )}
      {api.error ? (
        <p
          role="alert"
          className="rounded-xl border border-danger bg-danger-soft p-4 text-danger"
        >
          {api.error}
        </p>
      ) : null}
      {api.notice ? (
        <p
          role="status"
          className="rounded-xl bg-primary-soft p-4 text-primary-hover"
        >
          {api.notice}
        </p>
      ) : null}
      {api.pending ? (
        <p role="status" className="text-sm text-muted-foreground">
          กำลังดำเนินการ…
        </p>
      ) : null}
      {!boot.portal && screen !== "member" ? (
        <FilterField label="แบรนด์" htmlFor="consumer-brand">
          <select
            id="consumer-brand"
            className={`${SELECT} md:max-w-md`}
            value={draft.brand ?? ""}
            disabled={api.pending}
            onChange={(e) => brandChanged(e.target.value)}
          >
            {boot.brands.map((b) => (
              <option key={b.id} value={b.id}>
                {b.code} · {b.name}
              </option>
            ))}
          </select>
        </FilterField>
      ) : null}
      {simpleScreens ? (
        <>
          <FilterBar
            action={base}
            method="post"
            onSubmit={(e) => {
              e.preventDefault();
              const d = new FormData(e.currentTarget);
              api.run(() =>
                refresh({
                  ...draft,
                  text: String(d.get("consumer-search") ?? ""),
                }),
              );
            }}
            fields={
              <>
                <FilterField label="ตั้งแต่วันที่" htmlFor="consumer-from">
                  <Input
                    id="consumer-from"
                    type="date"
                    required
                    value={draft.from}
                    onChange={(e) =>
                      setDraft({ ...draft, from: e.target.value })
                    }
                  />
                </FilterField>
                <FilterField label="ถึงวันที่" htmlFor="consumer-to">
                  <Input
                    id="consumer-to"
                    type="date"
                    required
                    value={draft.to}
                    onChange={(e) => setDraft({ ...draft, to: e.target.value })}
                  />
                </FilterField>
                <FilterField label="ช่องทาง" htmlFor="consumer-channel">
                  <select
                    id="consumer-channel"
                    className={SELECT}
                    value={draft.channel ?? ""}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        channel: (e.target.value || null) as Channel | null,
                      })
                    }
                  >
                    <option value="">ทุกช่องทาง</option>
                    {Object.entries(CHANNELS).map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </select>
                </FilterField>
                <FilterField label="แคมเปญ" htmlFor="consumer-tag">
                  <select
                    id="consumer-tag"
                    className={SELECT}
                    value={draft.tag ?? ""}
                    onChange={(e) =>
                      setDraft({ ...draft, tag: e.target.value || null })
                    }
                  >
                    <option value="">ทุกแคมเปญ</option>
                    {tags.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </FilterField>
              </>
            }
            search={
              <SearchField
                key={`${filters.brand}:${filters.text}`}
                id="consumer-search"
                name="consumer-search"
                label="ค้นหารหัสสมาชิก / โทรศัพท์ / อีเมล"
                defaultValue={filters.text}
                maxLength={200}
              />
            }
            activeCount={Number(!!draft.tag) + Number(!!draft.channel)}
            submitLabel="แสดงข้อมูล"
          />
          <div className="flex flex-wrap gap-2" aria-label="ตัวกรองที่ใช้อยู่">
            <span className="rounded-full border border-border px-3 py-2 text-sm">
              {filters.from} – {filters.to}
            </span>
            {filters.channel ? (
              <Button
                variant="secondary"
                onClick={() =>
                  api.run(() => refresh({ ...filters, channel: null }))
                }
              >
                ล้างช่องทาง {CHANNELS[filters.channel]}
              </Button>
            ) : null}
            {filters.tag ? (
              <Button
                variant="secondary"
                onClick={() =>
                  api.run(() => refresh({ ...filters, tag: null }))
                }
              >
                ล้างแคมเปญ {tags.find((t) => t.id === filters.tag)?.name}
              </Button>
            ) : null}
            {filters.text ? (
              <Button
                variant="secondary"
                onClick={() => api.run(() => refresh({ ...filters, text: "" }))}
              >
                ล้างคำค้นหา
              </Button>
            ) : null}
          </div>
          <div
            className="flex flex-wrap gap-2"
            role="tablist"
            aria-label="รูปแบบรายงาน"
          >
            <Button
              role="tab"
              aria-selected={tab === "overview"}
              variant={tab === "overview" ? "default" : "secondary"}
              onClick={() => setTab("overview")}
            >
              ภาพรวมตามช่องทาง
            </Button>
            <Button
              role="tab"
              aria-selected={tab === "members"}
              variant={tab === "members" ? "default" : "secondary"}
              onClick={() => setTab("members")}
            >
              รายชื่อสมาชิก
            </Button>
            {!boot.portal ? (
              <Button
                variant="secondary"
                onClick={() => setAdd((v) => !v)}
                disabled={disabled}
              >
                <PlusIcon />
                เพิ่มสมาชิก
              </Button>
            ) : null}
          </div>
          {add && !boot.portal ? (
            <ConsumerCard title="เพิ่มสมาชิก">
              <ConsumerMemberForm
                brand={filters.brand}
                tags={tags}
                api={api}
                disabled={disabled}
                onSaved={() => refresh()}
              />
            </ConsumerCard>
          ) : null}
          {tab === "overview" ? (
            <ConsumerReportView report={report} onChannel={applyChannel} />
          ) : (
            <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(280px,1fr)]">
              <section>
                <h2 className="mb-3 text-xl font-semibold">
                  รายชื่อสมาชิก{" "}
                  <span className="text-sm text-muted-foreground">
                    แสดง {formatNumber(search.rows.length)} ราย
                  </span>
                </h2>
                <ReportTable
                  title="รายชื่อสมาชิก"
                  headers={[
                    "สมาชิก / ชื่อ",
                    "โทรศัพท์",
                    "ช่องทางแรก",
                    "ทุกช่องทาง",
                    "สมัคร / พบล่าสุด",
                  ]}
                  rows={search.rows.map((m) => [
                    <button
                      key="member"
                      className="min-h-11 text-left font-semibold text-primary underline-offset-4 hover:underline"
                      onClick={() =>
                        api.run(async () =>
                          setDetail(
                            await api.call(
                              "consumer_get",
                              { p_id: m.id },
                              detailSchema,
                            ),
                          ),
                        )
                      }
                    >
                      {m.member_no}
                      <small className="block font-normal">{m.full_name}</small>
                    </button>,
                    m.phone ?? m.email,
                    CHANNELS[m.first_channel],
                    <span
                      key="channels"
                      className="flex flex-wrap justify-end gap-1"
                    >
                      {m.channels.map((c) => (
                        <span
                          key={c}
                          className="rounded-full bg-primary-soft px-2 py-1 text-xs text-primary-hover"
                        >
                          {CHANNELS[c]}
                        </span>
                      ))}
                    </span>,
                    <span key="dates">
                      {formatDate(m.created_at)}
                      <small className="block">{formatDate(m.last_seen)}</small>
                    </span>,
                  ])}
                />
                {search.next_cursor ? (
                  <Button
                    className="mt-3"
                    variant="secondary"
                    disabled={api.pending}
                    onClick={() =>
                      api.run(() => refresh(filters, true, search.next_cursor))
                    }
                  >
                    โหลดสมาชิกถัดไป
                  </Button>
                ) : null}
              </section>
              <ConsumerCard title="เส้นทางสมาชิก">
                {detail ? (
                  <>
                    <p className="mb-4 font-semibold">
                      {detail.member.member_no} · {detail.member.full_name}
                    </p>
                    <Timeline
                      steps={detail.touches.map((t, i) => ({
                        key: String(t.id),
                        label: CHANNELS[t.channel],
                        detail: (
                          <>
                            {formatDateTime(t.occurred_at)}
                            <span className="block">
                              {t.campaign ?? "ไม่ระบุแคมเปญ"} · {t.result}
                            </span>
                          </>
                        ),
                        state:
                          i === detail.touches.length - 1 ? "current" : "done",
                      }))}
                    />
                    <Link
                      className={`${LINK} mt-4 w-full`}
                      href={`${base}/${detail.member.id}`}
                    >
                      รายละเอียด / แสดงข้อมูลเต็ม
                    </Link>
                  </>
                ) : (
                  <p className="text-muted-foreground">
                    เลือกสมาชิกเพื่อดูเส้นทางและแคมเปญที่เข้าร่วม
                  </p>
                )}
              </ConsumerCard>
            </div>
          )}
          {screen === "reports" || boot.portal ? (
            <ProcessingReports report={report} />
          ) : null}
          <ConsumerCard title="ส่งออก Excel 5 แผ่นงาน">
            <div className="flex flex-col gap-3">
              <p className="text-sm text-muted-foreground">
                ช่วงวันที่ของรายชื่อใช้วันที่สมัคร
                ข้อมูลการประมวลผลใช้วันที่เกิดงาน จำกัดครั้งละ 50,000 สมาชิก /
                เส้นทาง
              </p>
              <FilterField
                label="เหตุผลส่งออก (ไม่ใส่ข้อมูลส่วนบุคคล)"
                htmlFor="export-reason"
              >
                <Input
                  id="export-reason"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  minLength={5}
                  maxLength={200}
                />
              </FilterField>
              <label className="flex min-h-11 items-center gap-2">
                <input
                  type="checkbox"
                  checked={full}
                  onChange={(e) => setFull(e.target.checked)}
                  disabled={disabled}
                />
                แสดงข้อมูลเต็มในไฟล์ (บันทึกการเปิดเผยเพิ่ม)
              </label>
              <Button
                disabled={api.pending || reason.trim().length < 5}
                onClick={() => api.run(exportFile)}
              >
                <DownloadIcon />
                ส่งออก Excel
              </Button>
            </div>
          </ConsumerCard>
        </>
      ) : null}
      {screen === "member" && detail ? (
        <ConsumerMemberView
          key={detail.member.id}
          detail={detail}
          onDetail={setDetail}
          portal={boot.portal}
          brand={filters.brand}
          tags={tags}
          api={api}
          disabled={disabled}
        />
      ) : null}
      {screen === "import" ? (
        <ConsumerImportView
          key={filters.brand}
          brand={filters.brand}
          tags={tags}
          api={api}
          disabled={disabled}
          onCommitted={() => refresh()}
        />
      ) : null}
      {screen === "tags" ? (
        <>
          <ConsumerCard title={editingTag ? "แก้ไขแคมเปญ" : "สร้างแคมเปญ"}>
            <form
              key={editingTag?.id ?? "new"}
              className="flex flex-col gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget;
                const d = new FormData(form);
                api.run(async () => {
                  await api.call(
                    "consumer_tag_save",
                    {
                      p_customer_id: filters.brand,
                      p_id: editingTag?.id ?? null,
                      p_name: d.get("name"),
                      p_kind: d.get("kind"),
                      p_starts_on: d.get("start") || null,
                      p_ends_on: d.get("end") || null,
                    },
                    z.unknown(),
                  );
                  setEditingTag(null);
                  await refresh();
                  form.reset();
                  api.resetKeys();
                  api.setNotice("บันทึกแคมเปญแล้ว");
                });
              }}
            >
              <div className="grid gap-3 md:grid-cols-2">
                <FilterField label="ชื่อแคมเปญ" htmlFor="campaign-name">
                  <Input
                    id="campaign-name"
                    name="name"
                    defaultValue={editingTag?.name}
                    required
                    maxLength={100}
                    disabled={disabled}
                  />
                </FilterField>
                <FilterField label="ประเภทแคมเปญ" htmlFor="campaign-kind">
                  <select
                    id="campaign-kind"
                    name="kind"
                    className={SELECT}
                    defaultValue={editingTag?.kind ?? "online_campaign"}
                    disabled={disabled}
                  >
                    <option value="online_campaign">ออนไลน์</option>
                    <option value="offline_activation">กิจกรรมออฟไลน์</option>
                    <option value="ces">CES</option>
                    <option value="other">อื่นๆ</option>
                  </select>
                </FilterField>
                <FilterField label="วันเริ่ม" htmlFor="campaign-start">
                  <Input
                    id="campaign-start"
                    type="date"
                    name="start"
                    defaultValue={editingTag?.starts_on ?? ""}
                    disabled={disabled}
                  />
                </FilterField>
                <FilterField label="วันสิ้นสุด" htmlFor="campaign-end">
                  <Input
                    id="campaign-end"
                    type="date"
                    name="end"
                    defaultValue={editingTag?.ends_on ?? ""}
                    disabled={disabled}
                  />
                </FilterField>
              </div>
              <div className="flex gap-2">
                <Button type="submit" disabled={disabled || api.pending}>
                  <SaveIcon />
                  บันทึกแคมเปญ
                </Button>
                {editingTag ? (
                  <Button variant="ghost" onClick={() => setEditingTag(null)}>
                    ยกเลิกแก้ไข
                  </Button>
                ) : null}
              </div>
            </form>
          </ConsumerCard>
          <ReportTable
            title="แคมเปญทั้งหมด"
            headers={["ชื่อแคมเปญ", "ประเภท", "ช่วงเวลา", "แก้ไข"]}
            rows={tags.map((t) => [
              t.name,
              t.kind,
              `${t.starts_on ?? "—"} – ${t.ends_on ?? "—"}`,
              <Button
                key="edit"
                variant="secondary"
                disabled={disabled}
                onClick={() => setEditingTag(t)}
              >
                แก้ไขแคมเปญ
              </Button>,
            ])}
          />
        </>
      ) : null}
      {screen === "duplicates" ? (
        <>
          <ConsumerCard title="ค้นหาคนซ้ำจากชื่อคล้ายกัน">
            <p className="mb-3 text-muted-foreground">
              เสนอคู่ชื่อคล้ายอย่างน้อย 80% โดยคนหนึ่งมีเฉพาะเบอร์
              อีกคนมีเฉพาะอีเมล ไม่รวมให้อัตโนมัติ
            </p>
            <Button
              disabled={api.pending}
              onClick={() =>
                api.run(async () =>
                  setPairs(
                    await api.call(
                      "consumer_duplicate_candidates",
                      { p_customer_id: filters.brand, p_limit: 50 },
                      duplicateSchema,
                    ),
                  ),
                )
              }
            >
              <UsersIcon />
              ค้นหารายการซ้ำ
            </Button>
            <div className="mt-4">
              <FilterField label="เหตุผลรวมสมาชิก" htmlFor="duplicate-reason">
                <Input
                  id="duplicate-reason"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  maxLength={200}
                />
              </FilterField>
            </div>
          </ConsumerCard>
          <ReportTable
            title="คู่ที่อาจเป็นคนเดียวกัน"
            headers={[
              "สมาชิกที่จะเก็บ",
              "สมาชิกที่จะรวมเข้า",
              "ความคล้าย",
              "ยืนยัน",
            ]}
            rows={pairs.map((p) => [
              `${p.keep.member_no} · ${p.keep.full_name} · ${p.keep.phone ?? p.keep.email}`,
              `${p.merge.member_no} · ${p.merge.full_name} · ${p.merge.phone ?? p.merge.email}`,
              `${(p.similarity * 100).toFixed(1)}%`,
              <Button
                key="merge"
                variant="secondary"
                disabled={disabled || api.pending || reason.trim().length < 5}
                onClick={() =>
                  api.run(async () => {
                    await api.call(
                      "consumer_merge",
                      {
                        p_keep_id: p.keep.id,
                        p_merge_id: p.merge.id,
                        p_reason: reason,
                      },
                      z.unknown(),
                    );
                    setPairs(
                      await api.call(
                        "consumer_duplicate_candidates",
                        { p_customer_id: filters.brand, p_limit: 50 },
                        duplicateSchema,
                      ),
                    );
                    api.resetKeys();
                    api.setNotice("รวมสมาชิกแล้ว");
                  })
                }
              >
                <MergeIcon />
                รวมสมาชิก
              </Button>,
            ])}
          />
        </>
      ) : null}
      {screen === "logs" ? (
        <>
          <ConsumerCard title="บันทึกการเข้าถึง">
            <p className="mb-3 text-muted-foreground">
              {boot.isAdmin
                ? "ผู้ดูแลเห็นบันทึกของผู้ใช้ทุกคน"
                : "แสดงเฉพาะบันทึกของตนเอง"}{" "}
              · ไม่บันทึกคำค้นหาหรือข้อมูลติดต่อ
            </p>
            <Button
              disabled={api.pending}
              onClick={() =>
                api.run(async () =>
                  setLogs(
                    await api.call(
                      "consumer_access_logs",
                      { p_customer_id: filters.brand, p_limit: 200 },
                      logsSchema,
                    ),
                  ),
                )
              }
            >
              <RefreshCwIcon />
              โหลดบันทึก
            </Button>
            <div className="mt-4 flex flex-col gap-3">
              <FilterField
                label="เหตุผลส่งออกบันทึก"
                htmlFor="log-export-reason"
              >
                <Input
                  id="log-export-reason"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  minLength={5}
                  maxLength={200}
                />
              </FilterField>
              <Button
                variant="secondary"
                disabled={api.pending || reason.trim().length < 5}
                onClick={() => api.run(() => exportFile(true))}
              >
                <DownloadIcon />
                ส่งออกบันทึก Excel
              </Button>
            </div>
          </ConsumerCard>
          <ReportTable
            title="บันทึกการเข้าถึง"
            headers={["เวลา", "รหัสผู้ใช้", "การใช้งาน", "จำนวนแถว", "เหตุผล"]}
            rows={logs.map((l) => [
              formatDateTime(l.at),
              l.user_id,
              l.action,
              l.row_count,
              l.reason,
            ])}
          />
          {boot.isAdmin ? (
            <ConsumerCard title="ลบข้อมูลทั้งแบรนด์เมื่อสิ้นสุดสัญญา">
              <div className="flex flex-col gap-3">
                <p className="text-danger">
                  ลบชื่อและข้อมูลติดต่อทั้งหมดของแบรนด์ที่เลือก
                  รวมถึงค่าประวัติและข้อมูลพักนำเข้า
                </p>
                <FilterField
                  label="พิมพ์รหัสแบรนด์เพื่อยืนยัน"
                  htmlFor="purge-code"
                >
                  <Input
                    id="purge-code"
                    value={purge}
                    onChange={(e) => setPurge(e.target.value)}
                  />
                </FilterField>
                <FilterField label="เหตุผลสิ้นสุดสัญญา" htmlFor="purge-reason">
                  <Input
                    id="purge-reason"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    maxLength={200}
                  />
                </FilterField>
                <Button
                  variant="destructive"
                  disabled={
                    disabled ||
                    api.pending ||
                    purge !==
                      boot.brands.find((b) => b.id === filters.brand)?.code ||
                    reason.trim().length < 5
                  }
                  onClick={() =>
                    api.run(async () => {
                      await api.call(
                        "consumer_purge_customer",
                        {
                          p_customer_id: filters.brand,
                          p_confirm_code: purge,
                          p_reason: reason,
                        },
                        z.unknown(),
                      );
                      await refresh();
                      setPurge("");
                      api.setNotice("ลบข้อมูลส่วนบุคคลทั้งแบรนด์แล้ว");
                    })
                  }
                >
                  ยืนยันลบข้อมูลทั้งแบรนด์
                </Button>
              </div>
            </ConsumerCard>
          ) : null}
        </>
      ) : null}
      <p className="rounded-xl bg-primary-soft p-3 text-sm text-primary-hover">
        ปิดชื่อและข้อมูลติดต่อเป็นค่าเริ่มต้น ·
        แสดงข้อมูลเต็มและส่งออกต้องระบุเหตุผล ·
        เจ้าของสินค้าเห็นเฉพาะแบรนด์ของตน
      </p>
    </div>
  );
}
