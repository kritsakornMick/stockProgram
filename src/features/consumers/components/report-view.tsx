"use client";
import type { ReactNode } from "react";
import {
  UsersIcon,
  UserPlusIcon,
  RefreshCwIcon,
  MergeIcon,
  RouteIcon,
} from "lucide-react";
import { LiveKpiCard } from "@/components/live-kpi-card";
import {
  ResponsiveTable,
  Th,
  ROW,
  CELL,
  MobileLabel,
} from "@/components/responsive-table";
import { EmptyState } from "@/components/empty-state";
import { formatNumber } from "@/lib/dates";
import { CHANNELS, type ConsumerReport, type Channel } from "../types";

export function ReportTable({
  title,
  headers,
  rows,
  total,
}: {
  title: string;
  headers: string[];
  rows: ReactNode[][];
  total?: ReactNode[];
}) {
  if (!rows.length)
    return <EmptyState icon={UsersIcon} title={`ยังไม่มีข้อมูล${title}`} />;
  return (
    <ResponsiveTable
      caption={title}
      testId={`consumer-table-${title}`}
      minWidth="md:min-w-[640px]"
      head={headers.map((h, i) => (
        <Th key={h} en={h} th="" right={i > 0} />
      ))}
    >
      {[...rows, ...(total ? [total] : [])].map((row, i) => (
        <tr
          className={`${ROW} ${i === rows.length ? "bg-primary-soft font-bold" : ""}`}
          key={i}
        >
          {row.map((cell, j) => (
            <td
              key={j}
              className={`${CELL} col-span-2 break-words ${j > 0 ? "tabular-nums md:text-right" : "font-semibold"}`}
            >
              <MobileLabel>{headers[j]}</MobileLabel>
              {cell ?? "—"}
            </td>
          ))}
        </tr>
      ))}
    </ResponsiveTable>
  );
}
export const ConsumerCard = ({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) => (
  <section className="min-w-0 rounded-xl border border-border bg-card p-4 md:p-5">
    <h2 className="mb-4 text-lg font-semibold">{title}</h2>
    {children}
  </section>
);

export function ConsumerReportView({
  report,
  onChannel,
}: {
  report: ConsumerReport;
  onChannel: (channel: Channel) => void;
}) {
  const s = report.summary;
  const online = report.channels
    .filter((c) => c.channel_type === "online")
    .reduce((n, c) => n + c.members, 0);
  const offline = s.active - online;
  const ratio = s.active ? online / s.active : 0;
  const max = Math.max(1, ...report.months.map((m) => m.online + m.offline));
  const headers = [
    "แคมเปญ / ช่องทาง",
    "รับเข้า",
    "ใหม่",
    "อัปเดต",
    "ซ้ำรวมแล้ว",
    "ข้อมูลเสีย",
    "% ใช้ได้",
  ];
  const sum = (
    key: "received" | "new" | "updated" | "duplicates" | "invalid",
  ) => report.campaigns.reduce((n, c) => n + c[key], 0);
  return (
    <div className="flex flex-col gap-5" data-testid="consumer-overview">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {[
          ["สมาชิกทั้งหมด", s.active, UsersIcon],
          ["สมาชิกใหม่ในช่วงนี้", s.new, UserPlusIcon],
          ["อัปเดตข้อมูลเดิม", s.updated, RefreshCwIcon],
          ["รายการซ้ำที่รวมแล้ว", s.duplicates, MergeIcon],
          ["มาจากหลายช่องทาง", s.multi_channel, RouteIcon],
        ].map(([label, value, icon], index) => (
          <LiveKpiCard
            key={String(label)}
            label={String(label)}
            value={formatNumber(Number(value))}
            icon={icon as typeof UsersIcon}
            hint={
              index === 0
                ? "สะสมถึงวันสุดท้าย"
                : index === 1
                  ? "สมัครในช่วงวันที่"
                  : undefined
            }
          />
        ))}
      </div>
      <div className="grid gap-4 xl:grid-cols-[1.15fr_.85fr_1.1fr]">
        <ConsumerCard title="สมาชิกตามช่องทางแรก">
          {["online", "offline"].map((kind) => (
            <div key={kind} className="mb-5 last:mb-0">
              <h3 className="mb-2 text-sm font-semibold text-muted-foreground">
                {kind === "online" ? "Online · ออนไลน์" : "Offline · ออฟไลน์"}
              </h3>
              {report.channels
                .filter((c) => c.channel_type === kind)
                .map((c) => (
                  <button
                    key={c.channel}
                    onClick={() => onChannel(c.channel)}
                    className="mb-2 flex min-h-11 w-full flex-col gap-1 rounded-md text-left hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span className="flex w-full justify-between gap-2 text-sm">
                      <span>{CHANNELS[c.channel]}</span>
                      <span className="tabular-nums">
                        {formatNumber(c.members)} ·{" "}
                        {s.active
                          ? ((100 * c.members) / s.active).toFixed(1)
                          : 0}
                        %
                      </span>
                    </span>
                    <span className="h-2 w-full rounded-full bg-muted">
                      <span
                        className={`block h-2 rounded-full ${kind === "online" ? "bg-primary" : "bg-bronze"}`}
                        style={{
                          width: `${s.active ? (100 * c.members) / s.active : 0}%`,
                        }}
                      />
                    </span>
                  </button>
                ))}
            </div>
          ))}
          {!s.active ? (
            <p className="text-muted-foreground">ยังไม่มีสมาชิกในตัวกรองนี้</p>
          ) : null}
        </ConsumerCard>
        <ConsumerCard title="Online เทียบกับ Offline">
          <div className="flex justify-center">
            <svg
              viewBox="0 0 120 120"
              className="w-48"
              role="img"
              aria-label={`ออนไลน์ ${online} ออฟไลน์ ${offline}`}
            >
              <circle
                cx="60"
                cy="60"
                r="43"
                fill="none"
                stroke="var(--muted)"
                strokeWidth="14"
              />
              <circle
                cx="60"
                cy="60"
                r="43"
                fill="none"
                stroke="var(--bronze)"
                strokeWidth="14"
                strokeDasharray={`${s.active ? 270.18 : 0} 270.18`}
              />
              <circle
                cx="60"
                cy="60"
                r="43"
                fill="none"
                stroke="var(--primary)"
                strokeWidth="14"
                strokeDasharray={`${270.18 * ratio} 270.18`}
                transform="rotate(-90 60 60)"
              />
              <text
                x="60"
                y="58"
                textAnchor="middle"
                fill="var(--foreground)"
                fontSize="17"
                fontWeight="700"
              >
                {formatNumber(s.active)}
              </text>
              <text
                x="60"
                y="75"
                textAnchor="middle"
                fill="var(--muted-foreground)"
                fontSize="10"
              >
                สมาชิกทั้งหมด
              </text>
            </svg>
          </div>
          <div className="mt-3 flex justify-center gap-4 text-sm">
            <span>
              <i className="mr-1 inline-block size-2 rounded-full bg-primary" />
              Online {formatNumber(online)}
            </span>
            <span>
              <i className="mr-1 inline-block size-2 rounded-full bg-bronze" />
              Offline {formatNumber(offline)}
            </span>
          </div>
        </ConsumerCard>
        <ConsumerCard title="สมาชิกใหม่รายเดือน">
          <div className="flex h-52 items-end gap-1 border-b border-border pb-1">
            {report.months.map((m) => (
              <div
                key={m.month}
                className="flex h-full min-w-0 flex-1 flex-col justify-end text-center"
                title={`${m.month}: Online ${m.online}, Offline ${m.offline}`}
              >
                <span className="mb-1 text-[10px] tabular-nums">
                  {m.online + m.offline || ""}
                </span>
                <div
                  className="mx-auto flex w-4 max-w-full flex-col justify-end sm:w-5"
                  style={{
                    height: `${(180 * (m.online + m.offline)) / max}px`,
                  }}
                >
                  <span
                    className="block bg-bronze"
                    style={{ height: `${(180 * m.offline) / max}px` }}
                  />
                  <span
                    className="block bg-primary"
                    style={{ height: `${(180 * m.online) / max}px` }}
                  />
                </div>
                <span className="mt-2 text-[10px]">
                  {Number(m.month.slice(-2))}
                </span>
              </div>
            ))}
          </div>
          <p className="mt-3 text-center text-sm text-muted-foreground">
            เดือน (Asia/Bangkok) · Online สีเขียว · Offline สีบรอนซ์
          </p>
        </ConsumerCard>
      </div>
      <section>
        <h2 className="mb-3 text-xl font-semibold">ผลตามแคมเปญ</h2>
        <ReportTable
          title="แคมเปญ"
          headers={headers}
          rows={report.campaigns.map((c) => [
            <span key="name" className="block text-left">
              {c.name}
              <small className="block font-normal text-muted-foreground">
                {CHANNELS[c.channel]} · {c.starts_on ?? "ไม่ระบุช่วง"}
                {c.ends_on ? ` – ${c.ends_on}` : ""}
              </small>
            </span>,
            ...[c.received, c.new, c.updated, c.duplicates, c.invalid].map(
              formatNumber,
            ),
            `${c.valid_percent ?? 0}%`,
          ])}
          total={[
            "รวม",
            ...(
              ["received", "new", "updated", "duplicates", "invalid"] as const
            ).map((k) => formatNumber(sum(k))),
            `${sum("received") ? (((sum("received") - sum("invalid")) / sum("received")) * 100).toFixed(1) : 0}%`,
          ]}
        />
      </section>
    </div>
  );
}

export function ProcessingReports({ report }: { report: ConsumerReport }) {
  return (
    <div className="flex flex-col gap-5">
      <ConsumerCard title="ข้อมูลที่ติดต่อได้">
        <div className="flex flex-wrap gap-5 text-base">
          {[
            ["มีโทรศัพท์", report.summary.with_phone],
            ["มีอีเมล", report.summary.with_email],
            ["มีทั้งสองอย่าง", report.summary.with_both],
            ["ลบตามคำขอแล้ว", report.summary.erased],
            ["รวมเป็นสมาชิกอื่น", report.summary.merged],
          ].map(([label, n]) => (
            <p key={label}>
              <span className="text-muted-foreground">{label}</span>{" "}
              <strong>{formatNumber(Number(n))}</strong>
            </p>
          ))}
        </div>
      </ConsumerCard>
      <section>
        <h2 className="mb-3 text-xl font-semibold">งานประมวลผลรายเดือน</h2>
        <ReportTable
          title="งานประมวลผลรายเดือน"
          headers={[
            "เดือน",
            "รับเข้า",
            "ใหม่",
            "อัปเดต",
            "รวมซ้ำ",
            "เสีย",
            "ข้าม",
            "คีย์เพิ่ม",
            "คีย์แก้",
          ]}
          rows={report.processing.map((p) => [
            p.month,
            ...[
              p.received,
              p.new,
              p.updated,
              p.duplicates,
              p.invalid,
              p.skipped,
              p.key_in_added,
              p.key_in_edited,
            ].map(formatNumber),
          ])}
        />
      </section>
      <section>
        <h2 className="mb-3 text-xl font-semibold">
          งานประมวลผลและคุณภาพรายชุด
        </h2>
        <ReportTable
          title="คุณภาพรายชุด"
          headers={[
            "ชุดนำเข้า",
            "รับเข้า",
            "ใหม่ / แก้",
            "ซ้ำ / ข้าม",
            "เสีย",
            "ไม่มีชื่อ",
            "เบอร์ผิด",
            "อีเมลผิด",
            "ชื่อคล้าย",
            "% ใช้ได้",
          ]}
          rows={report.batches.map((b) => [
            b.batch_no,
            formatNumber(b.received),
            `${b.new} / ${b.updated}`,
            `${b.duplicates} / ${b.skipped}`,
            formatNumber(b.invalid),
            b.name_missing,
            b.phone_invalid,
            b.email_invalid,
            b.similar_name,
            `${b.received ? (((b.received - b.invalid) / b.received) * 100).toFixed(1) : 0}%`,
          ])}
        />
      </section>
      <section>
        <h2 className="mb-3 text-xl font-semibold">สมาชิกตามแคมเปญ</h2>
        <ReportTable
          title="สมาชิกตามแคมเปญ"
          headers={["แคมเปญ", "สมาชิก"]}
          rows={report.tags.map((t) => [t.name, formatNumber(t.members)])}
        />
      </section>
    </div>
  );
}
