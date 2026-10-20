"use client";
import { useRef, useState } from "react";
import Link from "next/link";
import { z } from "zod";
import { UploadIcon, DownloadIcon, CheckIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FilterField } from "@/components/filter-bar";
import {
  cleanConsumer,
  maskConsumer,
  mapConsumerRows,
  chunkConsumerRows,
  type ColumnMapping,
} from "../cleaning";
import {
  CHANNELS,
  channelType,
  importSchema,
  type ConsumerImport,
  type ConsumerTag,
  type Channel,
} from "../types";
import { ConsumerCard, ReportTable } from "./report-view";
import { ConsumerUiError, type ConsumerApi } from "./use-consumer-api";
export const SELECT =
  "min-h-11 w-full rounded-md border border-input bg-card px-3 text-base";
const matches = {
  new: "สมาชิกใหม่",
  update: "อัปเดต",
  review: "ต้องตรวจสอบ",
  invalid: "ข้อมูลเสีย",
  duplicate_in_file: "ซ้ำในไฟล์",
} as const;
const issues: Record<string, string> = {
  name_missing: "ไม่มีชื่อ",
  name_too_long: "ชื่อเกิน 200 ตัวอักษร",
  phone_invalid: "เบอร์ไม่ถูกต้อง",
  email_invalid: "อีเมลไม่ถูกต้อง",
  similar_name: "มีชื่อคล้ายกัน",
};

export function ConsumerImportView({
  brand,
  tags,
  api,
  disabled,
  onCommitted,
}: {
  brand: string | null;
  tags: ConsumerTag[];
  api: ConsumerApi;
  disabled: boolean;
  onCommitted: () => Promise<void>;
}) {
  const [channel, setChannel] = useState<Channel>("website");
  const [kind, setKind] = useState<"online" | "offline">("online");
  const [tag, setTag] = useState("");
  const [note, setNote] = useState("");
  const [table, setTable] = useState<string[][]>([]);
  const [fileName, setFileName] = useState("");
  const [mapping, setMapping] = useState<ColumnMapping>({
    name: 0,
    phone: 1,
    email: 2,
  });
  const [batch, setBatch] = useState<ConsumerImport | null>(null);
  const [filter, setFilter] = useState<string | null>("review");
  const [progress, setProgress] = useState(0);
  const [started, setStarted] = useState(false);
  const upload = useRef<{
    id: string;
    rows: ReturnType<typeof mapConsumerRows>;
    chunks: ReturnType<
      typeof chunkConsumerRows<ReturnType<typeof mapConsumerRows>[number]>
    >;
  } | null>(null);
  async function preview(id: string, match: string | null = filter, after = 0) {
    const result = await api.call(
      "consumer_import_detail",
      { p_batch_id: id, p_match: match, p_after: after, p_limit: 200 },
      importSchema,
    );
    setBatch(result);
  }
  function template() {
    const url = URL.createObjectURL(
      new Blob(
        [
          "\ufeffชื่อ,โทรศัพท์,อีเมล\nสมาชิกทดสอบ,0800000001,test1@example.com\n",
        ],
        { type: "text/csv;charset=utf-8" },
      ),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = "consumer-template.csv";
    a.click();
    URL.revokeObjectURL(url);
  }
  function remember(next: ColumnMapping) {
    setMapping(next);
    try {
      localStorage.setItem(
        `consumer-mapping:${brand}:${channel}`,
        JSON.stringify(next),
      );
    } catch {
      /* Mapping is optional; personal data is never persisted. */
    }
  }
  async function choose(file: File) {
    const form = new FormData();
    form.set("file", file);
    const response = await fetch("/api/consumers/parse", {
      method: "POST",
      body: form,
      cache: "no-store",
    });
    const result = z
      .discriminatedUnion("ok", [
        z.object({ ok: z.literal(true), data: z.array(z.array(z.string())) }),
        z.object({
          ok: z.literal(false),
          error: z.object({ message: z.string() }),
        }),
      ])
      .safeParse(await response.json());
    if (!result.success) throw new ConsumerUiError("อ่านไฟล์ไม่สำเร็จ");
    if (!result.data.ok) throw new ConsumerUiError(result.data.error.message);
    setTable(result.data.data);
    setFileName(file.name);
    upload.current = null;
    setStarted(false);
    setBatch(null);
    api.resetKeys();
    setProgress(0);
    try {
      const saved = JSON.parse(
        localStorage.getItem(`consumer-mapping:${brand}:${channel}`) ?? "null",
      ) as unknown;
      const parsed = z
        .object({
          name: z.number().int().min(0),
          phone: z.number().int().min(-1),
          email: z.number().int().min(-1),
        })
        .safeParse(saved);
      if (parsed.success) setMapping(parsed.data);
    } catch {
      /* Ignore a corrupt mapping. */
    }
  }
  async function start() {
    if (!brand) throw new ConsumerUiError("กรุณาเลือกแบรนด์");
    if (!upload.current) {
      const rows = mapConsumerRows(table, mapping);
      const b = await api.call(
        "consumer_import_start",
        {
          p_customer_id: brand,
          p_channel_type: kind,
          p_channel: channel,
          p_source_note: note || null,
          p_file_name: fileName,
          p_tag_id: tag || null,
        },
        z.object({ id: z.uuid() }),
      );
      upload.current = { id: b.id, rows, chunks: chunkConsumerRows(rows) };
      setStarted(true);
    }
    const current = upload.current;
    for (let i = 0; i < current.chunks.length; i++) {
      await api.call(
        "consumer_import_add_rows",
        { p_batch_id: current.id, p_rows: current.chunks[i] },
        z.unknown(),
      );
      setProgress(Math.round((100 * (i + 1)) / current.chunks.length));
    }
    await api.call(
      "consumer_import_check",
      { p_batch_id: current.id },
      z.unknown(),
    );
    await preview(current.id, "review");
    setFilter("review");
  }
  return (
    <div className="flex flex-col gap-5">
      <ConsumerCard title="นำเข้าสมาชิกจาก Excel / CSV">
        <div className="flex flex-col gap-4">
          <p className="text-muted-foreground">
            ไม่เกิน 20,000 แถว · 5 MB · ตรวจสอบก่อนยืนยันทุกครั้ง
          </p>
          <div className="grid gap-3 md:grid-cols-3">
            <FilterField label="ประเภทช่องทาง" htmlFor="import-kind">
              <select
                id="import-kind"
                className={SELECT}
                value={kind}
                onChange={(e) => {
                  const k = e.target.value as "online" | "offline";
                  setKind(k);
                  setChannel(k === "online" ? "website" : "offline_activation");
                }}
                disabled={started || disabled}
              >
                <option value="online">Online</option>
                <option value="offline">Offline</option>
              </select>
            </FilterField>
            <FilterField label="ช่องทางนำเข้า" htmlFor="import-channel">
              <select
                id="import-channel"
                className={SELECT}
                value={channel}
                onChange={(e) => setChannel(e.target.value as Channel)}
                disabled={started || disabled}
              >
                {Object.entries(CHANNELS)
                  .filter(
                    ([c]) =>
                      c === "other" || channelType(c as Channel) === kind,
                  )
                  .map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
              </select>
            </FilterField>
            <FilterField label="แคมเปญนำเข้า" htmlFor="import-tag">
              <select
                id="import-tag"
                className={SELECT}
                value={tag}
                onChange={(e) => setTag(e.target.value)}
                disabled={started || disabled}
              >
                <option value="">ไม่ระบุแคมเปญ</option>
                {tags.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </FilterField>
          </div>
          <FilterField
            label="รายละเอียดช่องทางเพิ่มเติม (ไม่ใส่ข้อมูลส่วนบุคคล)"
            htmlFor="import-note"
          >
            <Input
              id="import-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={200}
              disabled={disabled || started}
            />
          </FilterField>
          <FilterField label="ไฟล์สมาชิก" htmlFor="consumer-file">
            <Input
              id="consumer-file"
              type="file"
              accept=".xlsx,.csv"
              disabled={disabled || api.pending || started}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) api.run(() => choose(file));
              }}
            />
          </FilterField>
          <Button variant="secondary" onClick={template}>
            <DownloadIcon />
            ดาวน์โหลดไฟล์ตัวอย่าง
          </Button>
          {table.length && !batch ? (
            <>
              <h3 className="font-semibold">เลือกคอลัมน์ให้ตรงกับข้อมูล</h3>
              <div className="grid gap-3 md:grid-cols-3">
                {(["name", "phone", "email"] as const).map((field) => (
                  <FilterField
                    key={field}
                    htmlFor={`map-${field}`}
                    label={
                      {
                        name: "คอลัมน์ชื่อ",
                        phone: "คอลัมน์โทรศัพท์",
                        email: "คอลัมน์อีเมล",
                      }[field]
                    }
                  >
                    <select
                      id={`map-${field}`}
                      className={SELECT}
                      value={mapping[field]}
                      onChange={(e) =>
                        remember({
                          ...mapping,
                          [field]: Number(e.target.value),
                        })
                      }
                      disabled={started || api.pending}
                    >
                      {field !== "name" ? (
                        <option value={-1}>ไม่มีคอลัมน์นี้</option>
                      ) : null}
                      {table[0]?.map((h, i) => (
                        <option key={i} value={i}>
                          คอลัมน์ {i + 1}: {h.slice(0, 100)}
                        </option>
                      ))}
                    </select>
                  </FilterField>
                ))}
              </div>
              <ReportTable
                title="ตัวอย่างหลังทำความสะอาด"
                headers={["แถว", "ชื่อ", "โทรศัพท์", "อีเมล", "ตรวจสอบ"]}
                rows={table.slice(1, 4).map((row, i) => {
                  const c = cleanConsumer(
                    row[mapping.name],
                    row[mapping.phone],
                    row[mapping.email],
                  );
                  return [
                    i + 1,
                    maskConsumer(c.name, "name"),
                    maskConsumer(c.phone, "phone"),
                    maskConsumer(c.email, "email"),
                    c.issues.map((v) => issues[v] ?? v).join(", ") ||
                      "พร้อมตรวจจับคู่",
                  ];
                })}
              />
              <Button
                onClick={() => api.run(start)}
                disabled={disabled || api.pending}
              >
                <UploadIcon />
                {api.pending ? "กำลังส่งและตรวจสอบ…" : "ส่งไฟล์และตรวจสอบ"}
              </Button>
              <p role="status">
                ส่งแล้ว {progress}% ({table.length - 1} แถว)
              </p>
            </>
          ) : null}
        </div>
      </ConsumerCard>
      {batch ? (
        <>
          <ConsumerCard
            title={`${batch.batch.batch_no} · ${{ checking: "กำลังตรวจ", ready: "รอยืนยัน", committed: "นำเข้าแล้ว", discarded: "ยกเลิกแล้ว" }[batch.batch.status] ?? batch.batch.status}`}
          >
            <div className="flex flex-wrap gap-2">
              {Object.entries(matches).map(([m, label]) => (
                <Button
                  key={m}
                  variant={filter === m ? "default" : "secondary"}
                  disabled={api.pending}
                  onClick={() =>
                    api.run(async () => {
                      setFilter(m);
                      await preview(batch.batch.id, m);
                    })
                  }
                >
                  {label}{" "}
                  {
                    batch.batch[
                      `rows_${m === "update" ? "update" : m}` as keyof typeof batch.batch
                    ]
                  }
                </Button>
              ))}
            </div>
          </ConsumerCard>
          <ReportTable
            title="ผลการตรวจไฟล์"
            headers={[
              "แถว / ข้อมูลนำเข้า",
              "ประเด็น",
              "สมาชิกที่อาจตรงกัน",
              "ตัดสินใจ",
            ]}
            rows={batch.rows.map((row) => [
              <span key="row">
                แถว {row.row_no} · {row.name}
                <small className="block">
                  {row.phone ?? row.email ?? "ไม่มีข้อมูลติดต่อ"}
                </small>
              </span>,
              row.issues.map((i) => issues[i] ?? i).join(", ") ||
                matches[row.match as keyof typeof matches],
              <div key="candidates" className="space-y-2">
                {row.candidates.map((c) => (
                  <p key={c.id}>
                    {c.member_no} · {c.full_name}
                    <small className="block">
                      {c.phone} {c.email}
                    </small>
                    <Link
                      href={`/consumers/${c.id}`}
                      target="_blank"
                      className="inline-flex min-h-11 items-center text-primary underline"
                    >
                      ตรวจสมาชิก / ขอแสดงข้อมูลเต็ม
                    </Link>
                  </p>
                ))}
              </div>,
              row.match === "review" && batch.batch.status === "ready" ? (
                <div key="decision" className="flex flex-col gap-2">
                  <span>
                    {row.decision === "auto"
                      ? "ยังไม่ตัดสินใจ"
                      : ({
                          merge: "รวม",
                          skip: "ข้าม",
                          create_new: "สร้างใหม่",
                        }[row.decision] ?? row.decision)}
                  </span>
                  <select
                    aria-label={`ตัดสินใจแถว ${row.row_no}`}
                    className={SELECT}
                    value={
                      row.decision === "merge"
                        ? `merge:${row.decision_consumer_id}`
                        : row.decision
                    }
                    disabled={disabled || api.pending}
                    onChange={(e) => {
                      const [decision, id] = e.target.value.split(":");
                      api.run(async () => {
                        await api.call(
                          "consumer_import_decide",
                          {
                            p_batch_id: batch.batch.id,
                            p_row_no: row.row_no,
                            p_decision: decision,
                            p_consumer_id: id ?? null,
                          },
                          z.unknown(),
                        );
                        await preview(batch.batch.id);
                      });
                    }}
                  >
                    <option value="auto" disabled>
                      เลือกการตัดสินใจ
                    </option>
                    {row.candidates.map((c) => (
                      <option key={c.id} value={`merge:${c.id}`}>
                        รวมกับ {c.member_no}
                      </option>
                    ))}
                    <option value="create_new">
                      สร้างสมาชิกใหม่ด้วยข้อมูลติดต่อที่ไม่ซ้ำ
                    </option>
                    <option value="skip">ข้ามรายการ</option>
                  </select>
                </div>
              ) : (
                "—"
              ),
            ])}
          />
          {batch.rows.length === 200 ? (
            <Button
              variant="secondary"
              disabled={api.pending}
              onClick={() =>
                api.run(() =>
                  preview(
                    batch.batch.id,
                    filter,
                    batch.rows.at(-1)?.row_no ?? 0,
                  ),
                )
              }
            >
              200 แถวถัดไป
            </Button>
          ) : null}
          {batch.batch.status === "ready" ? (
            <div className="flex flex-wrap gap-3">
              <Button
                disabled={disabled || api.pending}
                onClick={() =>
                  api.run(async () => {
                    await api.call(
                      "consumer_import_commit",
                      { p_batch_id: batch.batch.id },
                      z.unknown(),
                    );
                    await preview(batch.batch.id);
                    await onCommitted();
                    api.setNotice("ยืนยันนำเข้าแล้ว");
                    api.resetKeys();
                  })
                }
              >
                <CheckIcon />
                ยืนยันนำเข้า
              </Button>
              <Button
                variant="destructive"
                disabled={disabled || api.pending}
                onClick={() =>
                  api.run(async () => {
                    await api.call(
                      "consumer_import_discard",
                      { p_batch_id: batch.batch.id },
                      z.unknown(),
                    );
                    await preview(batch.batch.id);
                    api.resetKeys();
                  })
                }
              >
                <XIcon />
                ยกเลิกชุดนำเข้า
              </Button>
            </div>
          ) : null}
          <p className="text-sm text-muted-foreground">
            สร้างใหม่จะใช้เฉพาะข้อมูลติดต่อที่ยังไม่มีสมาชิกอื่นใช้
            การรวมแถวเข้าไฟล์จะไม่ย้ายข้อมูลติดต่อจากสมาชิกอีกคน
            ต้องรวมสมาชิกเดิมที่หน้าหาคนซ้ำ
          </p>
          {["committed", "discarded"].includes(batch.batch.status) ? (
            <Button
              variant="secondary"
              onClick={() => {
                upload.current = null;
                setStarted(false);
                setBatch(null);
                setTable([]);
                setProgress(0);
                api.resetKeys();
              }}
            >
              นำเข้าไฟล์ใหม่
            </Button>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
